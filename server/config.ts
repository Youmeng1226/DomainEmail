import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import { isAcceptedDomain, parseEmailDomains } from "../app/lib/email-domains.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_PATH = path.join(__dirname, "..", "data", "config.json")

let cached: { mtimeMs: number; data: Record<string, string> } | null = null

/** Reads data/config.json, which the web app writes; re-read only when it changes. */
function readConfig(): Record<string, string> {
  try {
    const { mtimeMs } = fs.statSync(CONFIG_PATH)
    if (!cached || cached.mtimeMs !== mtimeMs) {
      cached = { mtimeMs, data: JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8")) }
    }
    return cached.data
  } catch {
    return cached?.data ?? {}
  }
}

/** Configured domain, or any subdomain of one when SUBDOMAIN_CATCHALL is on. */
export function isInboundDomain(domain: string): boolean {
  const config = readConfig()
  return isAcceptedDomain(domain, parseEmailDomains(config.EMAIL_DOMAINS), config.SUBDOMAIN_CATCHALL === "true")
}

/** Hours to keep catch-all temp mail; 0 means keep forever. */
export function getTempRetentionHours(): number {
  const hours = Number(readConfig().TEMP_EMAIL_RETENTION_HOURS || 0)
  return Number.isFinite(hours) && hours > 0 ? hours : 0
}
