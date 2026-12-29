export type ExpiryLevel = "expired" | "critical" | "soon" | "ok" | "none"

export const EXPIRY_CRITICAL_DAYS = 30
export const EXPIRY_SOON_DAYS = 60

export function daysUntil(date: string): number {
  const target = new Date(`${date}T00:00:00`)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((target.getTime() - today.getTime()) / 86400000)
}

export function expiryLevel(date?: string): ExpiryLevel {
  if (!date) return "none"
  const days = daysUntil(date)
  if (Number.isNaN(days)) return "none"
  if (days < 0) return "expired"
  if (days <= EXPIRY_CRITICAL_DAYS) return "critical"
  if (days <= EXPIRY_SOON_DAYS) return "soon"
  return "ok"
}

export const EXPIRY_TEXT_CLASS: Record<ExpiryLevel, string> = {
  expired: "text-red-600 font-semibold",
  critical: "text-red-500 font-medium",
  soon: "text-amber-600",
  ok: "text-muted-foreground",
  none: "text-muted-foreground",
}

export const EXPIRY_BORDER_CLASS: Record<ExpiryLevel, string> = {
  expired: "border-red-500/60 bg-red-500/10",
  critical: "border-red-400/60 bg-red-500/5",
  soon: "border-amber-400/60 bg-amber-500/5",
  ok: "border-primary/20",
  none: "border-primary/20",
}

/** Normalizes 2027-8-21, 2027.8.21 or 2027/08/21 to 2027-08-21; returns null when not a date. */
export function normalizeDate(input: string): string | null {
  const m = input.trim().match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/)
  if (!m) return null
  const [, y, mo, d] = m
  const date = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`
  const parsed = new Date(`${date}T00:00:00Z`)
  return parsed.getUTCMonth() + 1 === Number(mo) && parsed.getUTCDate() === Number(d) ? date : null
}
