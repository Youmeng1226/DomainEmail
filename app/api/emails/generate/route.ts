import { NextResponse } from "next/server"
import { nanoid } from "nanoid"
import { createDb } from "@/lib/db"
import { emails } from "@/lib/schema"
import { eq, and, gt, sql } from "drizzle-orm"
import { EXPIRY_OPTIONS } from "@/types/email"
import { EMAIL_CONFIG } from "@/config"
import { configStore } from "@/lib/config-store"
import { getUserId } from "@/lib/apiKey"
import { getUserRole } from "@/lib/auth"
import { ROLES } from "@/lib/permissions"
import { isAcceptedDomain, parseEmailDomains } from "@/lib/email-domains"


export async function POST(request: Request) {
  const db = createDb()

  const userId = await getUserId()
  const userRole = await getUserRole(userId!)

  try {
    if (userRole !== ROLES.EMPEROR) {
      const maxEmails = await configStore.get("MAX_EMAILS") || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString()
      const activeEmailsCount = await db
        .select({ count: sql<number>`count(*)` })
        .from(emails)
        .where(
          and(
            eq(emails.userId, userId!),
            gt(emails.expiresAt, new Date())
          )
        )
      
      if (Number(activeEmailsCount[0].count) >= Number(maxEmails)) {
        return NextResponse.json(
          { error: `已达到最大邮箱数量限制 (${maxEmails})` },
          { status: 403 }
        )
      }
    }

    let body: { name?: unknown; expiryTime?: unknown; domain?: unknown; subdomain?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { error: "请求体必须是合法的 JSON" },
        { status: 400 }
      )
    }
    const { name, expiryTime, domain: rawDomain, subdomain } = body as {
      name: string
      expiryTime: number
      domain: string
      subdomain?: string | boolean
    }

    if (!EXPIRY_OPTIONS.some(option => option.value === expiryTime)) {
      return NextResponse.json(
        { error: "无效的过期时间" },
        { status: 400 }
      )
    }

    const [domainString, subdomainCatchall] = await Promise.all([
      configStore.get("EMAIL_DOMAINS"),
      configStore.get("SUBDOMAIN_CATCHALL")
    ])
    const parsedDomains = parseEmailDomains(domainString)
    const domains = parsedDomains.length ? parsedDomains : ["moemail.app"]
    const catchallEnabled = subdomainCatchall === "true"
    let domain = (rawDomain || "").trim().replace(/^@+/, "").toLowerCase()

    // Optional subdomain prefix: a string ("abc", "a.b") or true for a random one.
    if (subdomain !== undefined && subdomain !== null && subdomain !== false && subdomain !== "") {
      if (!catchallEnabled) {
        return NextResponse.json(
          { error: "未开启子域名邮箱" },
          { status: 400 }
        )
      }
      const prefix = subdomain === true
        ? nanoid(6).toLowerCase().replace(/[^a-z0-9]/g, "x")
        : typeof subdomain === "string"
          ? subdomain.trim().toLowerCase().replace(/^\.+|\.+$/g, "")
          : ""
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(prefix)) {
        return NextResponse.json(
          { error: "无效的子域名" },
          { status: 400 }
        )
      }
      domain = `${prefix}.${domain}`
    }

    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain) ||
        !isAcceptedDomain(domain, domains, catchallEnabled)) {
      return NextResponse.json(
        { error: "无效的域名" },
        { status: 400 }
      )
    }

    const address = `${name || nanoid(8)}@${domain}`
    const existingEmail = await db.query.emails.findFirst({
      where: eq(sql`LOWER(${emails.address})`, address.toLowerCase())
    })

    if (existingEmail && existingEmail.userId !== null) {
      return NextResponse.json(
        { error: "该邮箱地址已被使用" },
        { status: 409 }
      )
    }

    const now = new Date()
    const expires = expiryTime === 0 
      ? new Date('9999-01-01T00:00:00.000Z')
      : new Date(now.getTime() + expiryTime)
    
    const emailData: typeof emails.$inferInsert = {
      address,
      createdAt: now,
      expiresAt: expires,
      userId: userId!
    }
    
    // A catch-all temp mailbox already holds mail for this address: take it over with its messages.
    const result = existingEmail
      ? await db.update(emails)
          .set({ userId: userId!, createdAt: now, expiresAt: expires })
          .where(eq(emails.id, existingEmail.id))
          .returning({ id: emails.id, address: emails.address })
      : await db.insert(emails)
          .values(emailData)
          .returning({ id: emails.id, address: emails.address })
    
    return NextResponse.json({ 
      id: result[0].id,
      email: result[0].address 
    })
  } catch (error) {
    console.error('Failed to generate email:', error)
    return NextResponse.json(
      { error: "创建邮箱失败" },
      { status: 500 }
    )
  }
} 