import { createDb } from "@/lib/db"
import { emails, messages, webhooks } from "@/lib/schema"
import { and, eq, gt, sql } from "drizzle-orm"
import { callWebhook } from "@/lib/webhook"
import { WEBHOOK_CONFIG } from "@/config"
import { timingSafeEqual } from "crypto"

/**
 * Inbound mail from ForwardEmail's webhook forwarding.
 *
 * Replaces the port 25 listener in server/smtp.ts: ForwardEmail's MX accepts the
 * message and POSTs it here as JSON, so this host never needs to expose 25 and
 * never needs its own IP reputation.
 *
 * DNS side (free plan uses TXT, paid plan configures the same in the dashboard):
 *   MX  @  mx1.forwardemail.net  priority 1
 *   MX  @  mx2.forwardemail.net  priority 1
 *   TXT @  forward-email=https://<host>/api/inbound/forwardemail?attachments=false&raw=false
 *   TXT @  v=spf1 mx ~all
 *
 * Retry semantics matter here. ForwardEmail POSTs up to 3 times per SMTP
 * connection, then answers the sending MTA with 421 so it retries for days
 * until we return 200. So a 5xx from this route means the mail stays queued
 * upstream, and a 200 means it is done. Anything permanent — unknown mailbox,
 * malformed body — must therefore answer 200, or the sender retries forever
 * over a condition that will never clear.
 */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** mailparser address field, e.g. {value: [{address, name}], text} */
interface ParsedAddress {
  value?: { address?: string; name?: string }[]
  text?: string
}

interface ForwardEmailPayload {
  /** Recipients this POST was grouped for — the authoritative delivery list. */
  recipients?: string[]
  session?: {
    /** Equals the X-Original-To header: the recipient before masked forwarding. */
    recipient?: string
    remoteAddress?: string
    clientHostname?: string
    arrivalDate?: string
  }
  from?: ParsedAddress
  to?: ParsedAddress | ParsedAddress[]
  subject?: string
  text?: string
  /** mailparser yields `false`, not `""`, when a message has no HTML part. */
  html?: string | false
  date?: string
  messageId?: string
  raw?: string
}

function addressesOf(field: ParsedAddress | ParsedAddress[] | undefined): string[] {
  if (!field) return []
  const list = Array.isArray(field) ? field : [field]
  return list.flatMap((entry) => (entry.value ?? []).map((v) => v.address).filter((a): a is string => !!a))
}

/**
 * `recipients` is what ForwardEmail says this POST is for, and it is the only
 * field that survives grouping (one POST can cover several aliases pointing at
 * the same URL). session.recipient and the To: header are fallbacks for the
 * single-recipient case.
 */
function resolveRecipients(payload: ForwardEmailPayload): string[] {
  const candidates = [
    ...(payload.recipients ?? []),
    ...(payload.session?.recipient ? [payload.session.recipient] : []),
  ]

  // The To: header is a last resort: on a forwarded message it can name an
  // address that was never a real envelope recipient (Bcc, list expansion).
  const resolved = candidates.length > 0 ? candidates : addressesOf(payload.to)

  return [...new Set(resolved.map((a) => a.trim().toLowerCase()).filter(Boolean))]
}

function senderOf(payload: ForwardEmailPayload): string {
  return addressesOf(payload.from)[0] ?? "unknown"
}

/**
 * Optional shared secret, checked against INBOUND_WEBHOOK_TOKEN. Left unset the
 * route stays open, which is how the DNS TXT record works without a token —
 * ForwardEmail's own guidance is to verify by reverse-resolving the client to
 * mx1/mx2.forwardemail.net instead. Setting the env var is strictly better,
 * since the endpoint is otherwise a public write path into every mailbox.
 */
function tokenAccepted(request: Request): boolean {
  const expected = process.env.INBOUND_WEBHOOK_TOKEN
  if (!expected) return true

  const url = new URL(request.url)
  const provided = url.searchParams.get("token") ?? request.headers.get("x-webhook-token") ?? ""

  // Length check first: timingSafeEqual throws on a length mismatch.
  if (provided.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
}

export async function POST(request: Request) {
  if (!tokenAccepted(request)) {
    console.warn("[inbound] Rejected POST with bad or missing token")
    // 401 is permanent, but answering 200 here would silently swallow real mail
    // if the token is ever misconfigured. Let ForwardEmail keep it queued.
    return Response.json({ error: "unauthorized" }, { status: 401 })
  }

  let payload: ForwardEmailPayload
  try {
    payload = (await request.json()) as ForwardEmailPayload
  } catch (error) {
    // Unparseable body will never parse on retry.
    console.error("[inbound] Malformed JSON body:", error)
    return Response.json({ ok: true, error: "malformed body" })
  }

  const recipients = resolveRecipients(payload)
  if (recipients.length === 0) {
    console.error("[inbound] No recipient could be resolved from payload")
    return Response.json({ ok: true, error: "no recipient" })
  }

  const from = senderOf(payload)
  const subject = payload.subject || "(No subject)"
  const content = payload.text || ""
  const html = typeof payload.html === "string" ? payload.html : ""
  const receivedAt = payload.date ? new Date(payload.date) : new Date()

  const db = createDb()
  const stored: { messageId: string; emailId: string; userId: string | null; toAddress: string }[] = []
  const unknown: string[] = []

  try {
    for (const address of recipients) {
      const target = await db.query.emails.findFirst({
        where: and(
          eq(sql`LOWER(${emails.address})`, address),
          gt(emails.expiresAt, new Date())
        ),
      })

      if (!target) {
        // Mailbox never existed or has expired. Both are permanent as far as
        // this message is concerned, so it is logged and dropped, not retried.
        unknown.push(address)
        continue
      }

      const saved = await db
        .insert(messages)
        .values({
          emailId: target.id,
          fromAddress: from,
          toAddress: address,
          subject,
          content,
          html,
          type: "received",
          receivedAt,
          sentAt: receivedAt,
        })
        .returning()
        .get()

      stored.push({
        messageId: saved.id,
        emailId: target.id,
        userId: target.userId,
        toAddress: address,
      })

      console.log(`[inbound] ${from} -> ${address}: ${subject}`)
    }
  } catch (error) {
    // A DB failure is transient: 500 keeps the message queued at ForwardEmail
    // so it arrives once the cause clears.
    console.error("[inbound] Failed to store message:", error)
    return Response.json({ error: "storage failure" }, { status: 500 })
  }

  if (unknown.length > 0) {
    console.log(`[inbound] Dropped unknown or expired recipients: ${unknown.join(", ")}`)
  }

  // Deliberately not awaited: callWebhook retries 3 times with a 10s timeout,
  // which can outlast ForwardEmail's 60s budget for this response. The Node
  // server outlives the request, so the promise still runs to completion.
  for (const message of stored) {
    void notifySubscriber(message).catch((error) =>
      console.error("[inbound] Subscriber webhook failed:", error)
    )
  }

  return Response.json({ ok: true, stored: stored.length, skipped: unknown.length })
}

/** Forwards the message on to the mailbox owner's own configured webhook. */
async function notifySubscriber(message: {
  messageId: string
  emailId: string
  userId: string | null
  toAddress: string
}) {
  if (!message.userId) return

  const db = createDb()
  const subscriber = await db.query.webhooks.findFirst({
    where: and(eq(webhooks.userId, message.userId), eq(webhooks.enabled, true)),
  })
  if (!subscriber) return

  const row = await db.query.messages.findFirst({
    where: eq(messages.id, message.messageId),
  })
  if (!row) return

  await callWebhook(subscriber.url, {
    event: WEBHOOK_CONFIG.EVENTS.NEW_MESSAGE,
    data: {
      emailId: message.emailId,
      messageId: message.messageId,
      fromAddress: row.fromAddress ?? "unknown",
      subject: row.subject,
      content: row.content,
      html: row.html ?? "",
      receivedAt: row.receivedAt.toISOString(),
      toAddress: message.toAddress,
    },
  })
}

/** Lets you confirm the route is reachable before pointing DNS at it. */
export async function GET() {
  return Response.json({ ok: true, endpoint: "forwardemail-inbound" })
}
