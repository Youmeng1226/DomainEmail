import { NextResponse } from "next/server"
import { and, asc, eq, gt, isNull, ne, or } from "drizzle-orm"
import { createDb } from "@/lib/db"
import { emails, messages } from "@/lib/schema"
import { getUserId } from "@/lib/apiKey"
import { accessibleEmailsCondition } from "@/lib/email-access"

const LIMIT = 20

/** Received messages newer than `since` (ms) across every mailbox the user can read, oldest first. */
export async function GET(request: Request) {
  const userId = await getUserId()
  if (!userId) {
    return NextResponse.json({ error: "未登录" }, { status: 401 })
  }

  const now = Date.now()
  const since = Number(new URL(request.url).searchParams.get("since"))
  if (!Number.isFinite(since) || since <= 0) {
    return NextResponse.json({ messages: [], now })
  }

  try {
    const db = createDb()
    const rows = await db
      .select({
        id: messages.id,
        emailId: messages.emailId,
        address: emails.address,
        temp: emails.userId,
        fromAddress: messages.fromAddress,
        subject: messages.subject,
        receivedAt: messages.receivedAt,
      })
      .from(messages)
      .innerJoin(emails, eq(messages.emailId, emails.id))
      .where(and(
        await accessibleEmailsCondition(userId),
        gt(messages.receivedAt, new Date(since)),
        or(ne(messages.type, "sent"), isNull(messages.type))
      ))
      .orderBy(asc(messages.receivedAt))
      .limit(LIMIT)

    return NextResponse.json({
      messages: rows.map(r => ({
        ...r,
        temp: r.temp === null,
        receivedAt: r.receivedAt.getTime(),
      })),
      now,
    })
  } catch (error) {
    console.error("Failed to fetch recent messages:", error)
    return NextResponse.json({ error: "获取新邮件失败" }, { status: 500 })
  }
}
