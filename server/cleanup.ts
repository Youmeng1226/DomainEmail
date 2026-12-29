import Database from "better-sqlite3"
import path from "path"
import { fileURLToPath } from "url"
import { getTempRetentionHours } from "./config.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, "..", "data", "moemail.db")

const CLEANUP_CONFIG = {
  // Batch processing size per run
  BATCH_SIZE: 2000,
} as const

/**
 * Cleanup task - replaces Cloudflare Scheduled Worker.
 * Deletes expired emails and their associated messages.
 */
export async function runCleanup() {
  const now = Date.now()

  try {
    const db = new Database(DB_PATH)
    db.pragma("journal_mode = WAL")
    db.pragma("foreign_keys = ON")

    try {
      const result = db.prepare(
        `DELETE FROM email 
         WHERE expires_at < ?
         LIMIT ?`
      ).run(now, CLEANUP_CONFIG.BATCH_SIZE)

      console.log(
        `[Cleanup] Deleted ${result.changes} expired emails and their associated messages`
      )

      const retentionHours = getTempRetentionHours()
      if (retentionHours > 0) {
        const cutoff = now - retentionHours * 3600_000
        const deletedMessages = db.prepare(
          `DELETE FROM message
           WHERE received_at < ?
             AND emailId IN (SELECT id FROM email WHERE userId IS NULL)`
        ).run(cutoff)
        const deletedEmails = db.prepare(
          `DELETE FROM email
           WHERE userId IS NULL AND created_at < ?
             AND NOT EXISTS (SELECT 1 FROM message WHERE message.emailId = email.id)`
        ).run(cutoff)
        // Keep a live temp mailbox's expires_at aligned with the retention
        // window: ones created before this setting existed, or while it was 0,
        // still carry the 9999 "permanent" marker.
        db.prepare(
          `UPDATE email SET expires_at = ?
           WHERE userId IS NULL AND expires_at > ?`
        ).run(now + retentionHours * 3600_000, now + retentionHours * 3600_000)
        console.log(
          `[Cleanup] Temp mail (>${retentionHours}h): deleted ${deletedMessages.changes} messages, ${deletedEmails.changes} empty mailboxes`
        )
      }
    } finally {
      db.close()
    }
  } catch (error) {
    console.error("[Cleanup] Failed:", error)
  }
}
