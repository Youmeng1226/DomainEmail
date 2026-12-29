import { PERMISSIONS, Role, ROLES } from "@/lib/permissions"
import { configStore } from "@/lib/config-store"
import { EMAIL_CONFIG } from "@/config"
import { checkPermission } from "@/lib/auth"
import { parseEmailDomains } from "@/lib/email-domains"


export async function GET() {
  const canManageConfig = await checkPermission(PERMISSIONS.MANAGE_CONFIG)
  const [
    defaultRole,
    emailDomains,
    adminContact,
    maxEmails,
    turnstileEnabled,
    turnstileSiteKey,
    turnstileSecretKey,
    tempEmailRetentionHours,
    emailDomainExpiries,
    subdomainCatchall
  ] = await Promise.all([
    configStore.get("DEFAULT_ROLE"),
    configStore.get("EMAIL_DOMAINS"),
    configStore.get("ADMIN_CONTACT"),
    configStore.get("MAX_EMAILS"),
    configStore.get("TURNSTILE_ENABLED"),
    configStore.get("TURNSTILE_SITE_KEY"),
    configStore.get("TURNSTILE_SECRET_KEY"),
    configStore.get("TEMP_EMAIL_RETENTION_HOURS"),
    configStore.get("EMAIL_DOMAIN_EXPIRIES"),
    configStore.get("SUBDOMAIN_CATCHALL")
  ])

  return Response.json({
    defaultRole: defaultRole || ROLES.CIVILIAN,
    emailDomains: parseEmailDomains(emailDomains).join(",") || "moemail.app",
    adminContact: adminContact || "",
    maxEmails: maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString(),
    turnstile: canManageConfig ? {
      enabled: turnstileEnabled === "true",
      siteKey: turnstileSiteKey || "",
      secretKey: turnstileSecretKey || "",
    } : undefined,
    tempEmailRetentionHours: canManageConfig ? (tempEmailRetentionHours || "0") : undefined,
    subdomainCatchall: subdomainCatchall === "true",
    emailDomainExpiries: (() => {
      try { return JSON.parse(emailDomainExpiries || "{}") } catch { return {} }
    })()
  })
}

export async function POST(request: Request) {
  const canAccess = await checkPermission(PERMISSIONS.MANAGE_CONFIG)

  if (!canAccess) {
    return Response.json({
      error: "权限不足"
    }, { status: 403 })
  }

  // Every field is optional: omitted fields keep their current value.
  const {
    defaultRole,
    emailDomains,
    adminContact,
    maxEmails,
    turnstile,
    tempEmailRetentionHours,
    emailDomainExpiries,
    subdomainCatchall
  } = await request.json() as {
    defaultRole?: Exclude<Role, typeof ROLES.EMPEROR>,
    emailDomains?: string,
    adminContact?: string,
    maxEmails?: string | number,
    tempEmailRetentionHours?: string | number,
    emailDomainExpiries?: Record<string, string>,
    subdomainCatchall?: boolean,
    turnstile?: {
      enabled: boolean,
      siteKey: string,
      secretKey: string
    }
  }

  const updates: [string, string][] = []

  if (defaultRole !== undefined) {
    if (![ROLES.DUKE, ROLES.KNIGHT, ROLES.CIVILIAN].includes(defaultRole)) {
      return Response.json({ error: "无效的角色" }, { status: 400 })
    }
    updates.push(["DEFAULT_ROLE", defaultRole])
  }

  if (turnstile !== undefined) {
    if (turnstile.enabled && (!turnstile.siteKey || !turnstile.secretKey)) {
      return Response.json({ error: "Turnstile 启用时需要提供 Site Key 和 Secret Key" }, { status: 400 })
    }
    updates.push(
      ["TURNSTILE_ENABLED", Boolean(turnstile.enabled).toString()],
      ["TURNSTILE_SITE_KEY", turnstile.siteKey || ""],
      ["TURNSTILE_SECRET_KEY", turnstile.secretKey || ""]
    )
  }

  if (emailDomains !== undefined) {
    const normalizedDomains = parseEmailDomains(emailDomains)
    if (normalizedDomains.length === 0) {
      return Response.json({ error: "请至少配置一个邮箱域名" }, { status: 400 })
    }
    const invalidDomain = normalizedDomains.find(d => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d))
    if (invalidDomain) {
      return Response.json({ error: `无效的域名: ${invalidDomain}` }, { status: 400 })
    }
    updates.push(["EMAIL_DOMAINS", normalizedDomains.join(",")])
  }

  if (adminContact !== undefined) {
    updates.push(["ADMIN_CONTACT", adminContact])
  }

  if (maxEmails !== undefined) {
    if (!/^\d+$/.test(String(maxEmails)) || Number(maxEmails) < 1) {
      return Response.json({ error: "无效的最大邮箱数量" }, { status: 400 })
    }
    updates.push(["MAX_EMAILS", String(Number(maxEmails))])
  }

  if (tempEmailRetentionHours !== undefined) {
    if (!/^\d+$/.test(String(tempEmailRetentionHours))) {
      return Response.json({ error: "无效的临时邮件保留时长" }, { status: 400 })
    }
    updates.push(["TEMP_EMAIL_RETENTION_HOURS", String(Number(tempEmailRetentionHours))])
  }

  if (subdomainCatchall !== undefined) {
    updates.push(["SUBDOMAIN_CATCHALL", Boolean(subdomainCatchall).toString()])
  }

  if (emailDomainExpiries !== undefined) {
    if (typeof emailDomainExpiries !== "object" || emailDomainExpiries === null || Array.isArray(emailDomainExpiries)) {
      return Response.json({ error: "无效的域名过期时间配置" }, { status: 400 })
    }
    const entries = Object.entries(emailDomainExpiries).filter(([, v]) => v !== "")
    const invalid = entries.find(([d, v]) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(v))
    if (invalid) {
      return Response.json({ error: `无效的域名过期时间: ${invalid[0]}` }, { status: 400 })
    }
    updates.push(["EMAIL_DOMAIN_EXPIRIES", JSON.stringify(Object.fromEntries(entries))])
  }

  for (const [key, value] of updates) {
    await configStore.put(key, value)
  }

  return Response.json({ success: true })
}
