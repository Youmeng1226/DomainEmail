import { checkPermission } from "@/lib/auth"
import { PERMISSIONS } from "@/lib/permissions"
import { createDb } from "@/lib/db"
import { accessLogs } from "@/lib/schema"
import { desc, inArray } from "drizzle-orm"

export async function GET(request: Request) {
  if (!await checkPermission(PERMISSIONS.MANAGE_CONFIG)) {
    return Response.json({ error: "权限不足" }, { status: 403 })
  }

  const url = new URL(request.url)
  const events = url.searchParams.get("events")?.split(",").filter(Boolean)
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 200, 1), 1000)

  const db = createDb()
  const logs = await db.select().from(accessLogs)
    .where(events?.length ? inArray(accessLogs.event, events) : undefined)
    .orderBy(desc(accessLogs.id))
    .limit(limit)

  return Response.json({ logs })
}
