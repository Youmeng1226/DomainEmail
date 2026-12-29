import { startSmtpServer } from "./smtp.js"
import { runCleanup } from "./cleanup.js"
import cron from "node-cron"

/**
 * Custom server entry point.
 * 
 * Starts auxiliary services alongside Next.js:
 * - SMTP server for email reception (port 25)
 * - Cron job for expired email cleanup (every hour)
 * 
 * Next.js itself should be started separately with `npm run dev` or `npm start`.
 * This script handles only the background services.
 */

// Start SMTP server
console.log("[Server] Starting SMTP server...")
startSmtpServer()

// Schedule cleanup every hour
cron.schedule("0 * * * *", async () => {
  console.log("[Server] Running scheduled cleanup...")
  await runCleanup()
})

console.log("[Server] Background services started!")
console.log("[Server] - SMTP: listening on port " + (process.env.SMTP_PORT || "25"))
console.log("[Server] - Cleanup: scheduled every hour")
console.log("[Server] Start Next.js separately with: npm run dev")
