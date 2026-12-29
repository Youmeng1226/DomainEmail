import { createDb } from "./db"
import { accessLogs } from "./schema"
import { lt } from "drizzle-orm"

export type AccessEvent = "login_success" | "login_failed" | "login_blocked" | "api_key" | "api_key_invalid"

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000
const FAIL_WINDOW_MS = 15 * 60 * 1000
const MAX_FAILS_PER_IP = 5
const MAX_FAILS_PER_USER = 20
const API_LOG_INTERVAL_MS = 10 * 60 * 1000

export function getClientIp(headers: Headers): string {
  return headers.get("x-real-ip")
    || headers.get("x-forwarded-for")?.split(",")[0].trim()
    || "unknown"
}

export async function logAccess(entry: {
  event: AccessEvent
  ip: string
  userAgent?: string | null
  username?: string | null
  userId?: string | null
  apiKeyName?: string | null
}) {
  try {
    const db = createDb()
    await db.insert(accessLogs).values({
      event: entry.event,
      ip: entry.ip,
      userAgent: entry.userAgent?.slice(0, 300) ?? null,
      username: entry.username?.slice(0, 100) ?? null,
      userId: entry.userId ?? null,
      apiKeyName: entry.apiKeyName ?? null,
    })
    if (Math.random() < 0.01) {
      await db.delete(accessLogs).where(lt(accessLogs.createdAt, new Date(Date.now() - RETENTION_MS)))
    }
  } catch (error) {
    console.error("Failed to write access log:", error)
  }
}

const failures = new Map<string, number[]>()

function recentFailures(key: string, now: number): number[] {
  const list = (failures.get(key) ?? []).filter(t => now - t < FAIL_WINDOW_MS)
  if (list.length) failures.set(key, list)
  else failures.delete(key)
  return list
}

/** Minutes until the IP or username may try again, or 0 if not locked. */
export function loginLockMinutes(ip: string, username: string): number {
  const now = Date.now()
  const checks: [string, number][] = [[`ip:${ip}`, MAX_FAILS_PER_IP], [`user:${username.toLowerCase()}`, MAX_FAILS_PER_USER]]
  let waitMs = 0
  for (const [key, max] of checks) {
    const list = recentFailures(key, now)
    if (list.length >= max) waitMs = Math.max(waitMs, list[list.length - max] + FAIL_WINDOW_MS - now)
  }
  return waitMs > 0 ? Math.ceil(waitMs / 60000) : 0
}

export function recordLoginFailure(ip: string, username: string) {
  const now = Date.now()
  for (const key of [`ip:${ip}`, `user:${username.toLowerCase()}`]) {
    failures.set(key, [...recentFailures(key, now), now])
  }
}

export function clearLoginFailures(ip: string) {
  failures.delete(`ip:${ip}`)
}

const lastApiLog = new Map<string, number>()

/** Logs API key use at most once per key+IP every 10 minutes. */
export function shouldLogApiUse(key: string, ip: string): boolean {
  const id = `${key}:${ip}`
  const now = Date.now()
  if (now - (lastApiLog.get(id) ?? 0) < API_LOG_INTERVAL_MS) return false
  lastApiLog.set(id, now)
  if (lastApiLog.size > 5000) {
    for (const [k, t] of lastApiLog) if (now - t >= API_LOG_INTERVAL_MS) lastApiLog.delete(k)
  }
  return true
}
