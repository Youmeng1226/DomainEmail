import { SMTPServer, type SMTPServerSession } from "smtp-server"
import { simpleParser, type ParsedMail } from "mailparser"
import Database from "better-sqlite3"
import path from "path"
import { fileURLToPath } from "url"
import { resolveInboundToAddress } from "../app/lib/inbound-address.js"
import { getTempRetentionHours, isInboundDomain } from "./config.js"
import { liveMailToken, type LiveMail } from "../app/lib/live-mail.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, "..", "data", "moemail.db")

const SMTP_PORT = parseInt(process.env.SMTP_PORT || "25")
const MAX_CLIENTS = parseInt(process.env.SMTP_MAX_CLIENTS || "200")
const MAX_SIZE = parseInt(process.env.SMTP_MAX_SIZE || String(25 * 1024 * 1024))
const WEBHOOK_TIMEOUT = 10_000
const LIVE_MAIL_URL = `http://127.0.0.1:${process.env.PORT || "3000"}/api/emails/stream`
const DEBUG = process.env.SMTP_DEBUG === "1"

/**
 * Single shared connection, opened once for the lifetime of the process.
 * Opening and closing a connection per message triggers a WAL checkpoint every
 * time, which costs far more than the insert itself.
 *
 * busy_timeout matters because the Next.js process writes to the same file:
 * SQLite allows only one writer at a time, so concurrent bursts have to wait
 * rather than fail immediately.
 */
const db = new Database(DB_PATH, { timeout: 15000 })
db.pragma("journal_mode = WAL")
db.pragma("busy_timeout = 15000")
db.pragma("foreign_keys = ON")
db.pragma("synchronous = NORMAL")

interface EmailTarget {
  /** Empty for a catch-all recipient whose temp mailbox is created on delivery. */
  id: string
  userId: string | null
}

/** Far-future expiry, same as mailboxes created as "permanent". */
const PERMANENT_EXPIRY = new Date("9999-01-01T00:00:00.000Z").getTime()

interface SavedMessage {
  messageId: string
  deliveryAddress: string
  emailId: string
  userId: string | null
  toAddress: string
  fromAddress: string
  subject: string
  content: string
  html: string
  receivedAt: number
}

/** Recipients resolved during RCPT TO, so onData doesn't have to look them up again. */
type Session = SMTPServerSession & { targets?: Map<string, EmailTarget> }

/**
 * Prepared lazily: the tables may not exist yet on a fresh deploy, and a
 * failure here should reject the mail with a 4xx rather than kill the process.
 */
let statements: ReturnType<typeof prepare> | null = null

function prepare() {
  const findEmail = db.prepare(
    "SELECT id, userId FROM email WHERE LOWER(address) = LOWER(?) AND expires_at > ?"
  )
  const insertMessage = db.prepare(
    `INSERT INTO message (id, emailId, from_address, to_address, subject, content, html, type, received_at, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'received', ?, ?)`
  )
  const findWebhook = db.prepare(
    "SELECT url FROM webhook WHERE user_id = ? AND enabled = 1"
  )
  const insertTempEmail = db.prepare(
    `INSERT INTO email (id, address, userId, created_at, expires_at)
     VALUES (?, ?, NULL, ?, ?) ON CONFLICT(address) DO NOTHING`
  )
  const findEmailAny = db.prepare(
    "SELECT id, userId FROM email WHERE LOWER(address) = LOWER(?)"
  )
  const bumpTempExpiry = db.prepare(
    "UPDATE email SET expires_at = ? WHERE id = ? AND userId IS NULL"
  )
  const insertAll = db.transaction((rows: SavedMessage[]) => {
    const retentionMs = getTempRetentionHours() * 3600_000
    for (const row of rows) {
      if (!row.emailId) {
        const expiry = retentionMs ? row.receivedAt + retentionMs : PERMANENT_EXPIRY
        insertTempEmail.run(crypto.randomUUID(), row.deliveryAddress, row.receivedAt, expiry)
        const target = findEmailAny.get(row.deliveryAddress) as EmailTarget
        row.emailId = target.id
        row.userId = target.userId
      }
      // Each new message extends a catch-all temp mailbox's life by the
      // retention window; a 0 retention means permanent.
      if (row.userId === null && retentionMs) {
        bumpTempExpiry.run(row.receivedAt + retentionMs, row.emailId)
      }
      insertMessage.run(
        row.messageId,
        row.emailId,
        row.fromAddress,
        row.toAddress,
        row.subject,
        row.content,
        row.html,
        row.receivedAt,
        row.receivedAt
      )
    }
  })

  return { findEmail, findWebhook, insertAll }
}

function getStatements() {
  if (!statements) {
    statements = prepare()
  }
  return statements
}

function envelopeFrom(session: Session, parsed: ParsedMail) {
  const mailFrom = session.envelope.mailFrom
  if (mailFrom && typeof mailFrom === "object" && mailFrom.address) {
    return mailFrom.address
  }
  return parsed.from?.value[0]?.address || "unknown"
}

/**
 * Persists one row per recipient in a single transaction and returns what was
 * written, so webhooks can be fired after the SMTP transaction is closed.
 */
function saveMessages(parsed: ParsedMail, session: Session): SavedMessage[] {
  const fromAddress = envelopeFrom(session, parsed)
  const receivedAt = Date.now()
  const subject = parsed.subject || "(No subject)"
  const content = parsed.text || ""
  const html = parsed.html || ""

  const rows: SavedMessage[] = []

  for (const rcpt of session.envelope.rcptTo) {
    const deliveryAddress = rcpt.address.toLowerCase()
    const target = session.targets?.get(deliveryAddress)

    // onRcptTo already resolved every accepted recipient.
    if (!target) {
      console.log(`[SMTP] Skipping unresolved recipient: ${deliveryAddress}`)
      continue
    }

    rows.push({
      messageId: crypto.randomUUID(),
      deliveryAddress,
      emailId: target.id,
      userId: target.userId,
      toAddress: resolveInboundToAddress(deliveryAddress, parsed.headers),
      fromAddress,
      subject,
      content,
      html,
      receivedAt,
    })
  }

  if (rows.length === 0) return rows

  getStatements().insertAll(rows)

  for (const row of rows) {
    console.log(`[SMTP] Email from ${row.fromAddress} to ${row.toAddress}: ${row.subject}`)
    console.log(`[SMTP] Message saved: ${row.subject}`)
  }

  return rows
}

/**
 * Fired after the SMTP transaction is acknowledged: a slow or hanging endpoint
 * must never hold the mail connection open.
 */
async function notifyWebhook(message: SavedMessage) {
  if (!message.userId) return

  let webhook: { url: string } | undefined
  try {
    webhook = getStatements().findWebhook.get(message.userId) as { url: string } | undefined
  } catch (error) {
    console.error("[SMTP] Webhook lookup failed:", error)
    return
  }

  if (!webhook) return

  try {
    await fetch(webhook.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Event": "new_message",
      },
      body: JSON.stringify({
        emailId: message.emailId,
        messageId: message.messageId,
        fromAddress: message.fromAddress,
        subject: message.subject,
        content: message.content,
        html: message.html,
        receivedAt: new Date(message.receivedAt).toISOString(),
        toAddress: message.toAddress,
      }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT),
    })
    console.log(`[SMTP] Webhook sent to ${webhook.url}`)
  } catch (error) {
    console.error("[SMTP] Webhook failed:", error)
  }
}

/** Pushes new messages to open browser tabs via the Next.js process. */
async function notifyLive(saved: SavedMessage[]) {
  const mails: LiveMail[] = saved.map(m => ({
    id: m.messageId,
    emailId: m.emailId,
    address: m.deliveryAddress,
    userId: m.userId,
    fromAddress: m.fromAddress,
    subject: m.subject,
    receivedAt: m.receivedAt,
  }))
  try {
    await fetch(LIVE_MAIL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Live-Mail-Token": liveMailToken() },
      body: JSON.stringify(mails),
      signal: AbortSignal.timeout(5_000),
    })
  } catch (error) {
    if (DEBUG) console.error("[SMTP] Live notify failed:", error)
  }
}

/**
 * SMTP Server for receiving emails.
 * Replaces Cloudflare Email Workers.
 *
 * Listens on port 25 (or SMTP_PORT env var).
 * When an email arrives:
 *   1. Reject unknown or expired recipients at RCPT TO
 *   2. Parse the email content straight off the stream
 *   3. Save one message per recipient
 *   4. Trigger any configured webhooks, after the transaction is closed
 */
export function startSmtpServer() {
  const server = new SMTPServer({
    // No authentication required for receiving
    authOptional: true,
    disabledCommands: ["AUTH"],

    // Allow connections without STARTTLS in development
    secure: false,

    // Advertised in EHLO, and enforced while reading the stream
    size: MAX_SIZE,

    // Bounds memory and event-loop pressure under a burst; excess connections
    // are turned away and the sending MTA retries later.
    maxClients: MAX_CLIENTS,

    onConnect(session, callback) {
      if (DEBUG) console.log(`[SMTP] Connection from ${session.remoteAddress}`)
      callback()
    },

    // Reject unknown recipients here rather than accepting and discarding them:
    // the sender gets a real answer, and spam is dropped before the body is
    // transferred.
    onRcptTo(address, session, callback) {
      const rcpt = address.address.toLowerCase()
      let target: EmailTarget | undefined

      try {
        target = getStatements().findEmail.get(rcpt, Date.now()) as EmailTarget | undefined
      } catch (error) {
        console.error("[SMTP] Recipient lookup failed:", error)
        callback(new Error("451 Temporary failure, try again later"))
        return
      }

      // Catch-all: an address nobody created yet, on a configured domain (or a
      // subdomain of one, if enabled), goes to a temp mailbox.
      if (!target && isInboundDomain(rcpt.split("@").pop() || "")) {
        target = { id: "", userId: null }
      }

      if (!target) {
        console.log(`[SMTP] Rejected unknown recipient: ${rcpt}`)
        callback(new Error("550 No such user here"))
        return
      }

      const s = session as Session
      if (!s.targets) {
        s.targets = new Map()
      }
      s.targets.set(rcpt, target)

      console.log(`[SMTP] Recipient: ${address.address}`)
      callback()
    },

    // Parse straight from the stream: buffering chunk.toString() into a string
    // corrupts multi-byte characters split across chunk boundaries, and grows
    // without bound.
    onData(stream, session, callback) {
      simpleParser(stream)
        .then((parsed) => {
          if (stream.sizeExceeded) {
            console.log("[SMTP] Message rejected: size limit exceeded")
            callback(new Error("552 Message exceeds maximum size"))
            return
          }

          const saved = saveMessages(parsed, session as Session)
          callback()

          if (saved.length) void notifyLive(saved)
          for (const message of saved) {
            void notifyWebhook(message)
          }
        })
        .catch((error) => {
          // 451 makes the sending MTA retry instead of losing the mail: a 250
          // here would tell the sender it was delivered.
          console.error("[SMTP] Error processing email:", error)
          callback(new Error("451 Temporary failure, try again later"))
        })
    },
  })

  server.listen(SMTP_PORT, () => {
    console.log(`[SMTP] Server listening on port ${SMTP_PORT}`)
    console.log(`[SMTP] maxClients=${MAX_CLIENTS} maxSize=${MAX_SIZE}`)
  })

  server.on("error", (err) => {
    console.error("[SMTP] Server error:", err)
  })

  return server
}

// Run directly if this file is executed
if (import.meta.url === `file://${process.argv[1]}`) {
  startSmtpServer()
}
