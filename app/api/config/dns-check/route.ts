import { checkPermission } from "@/lib/auth"
import { PERMISSIONS } from "@/lib/permissions"
import { configStore } from "@/lib/config-store"
import { checkDomain, expectedIp, type DnsCheckResult } from "@/lib/dns-check"

export async function POST(request: Request) {
  if (!await checkPermission(PERMISSIONS.MANAGE_CONFIG)) {
    return Response.json({ error: "权限不足" }, { status: 403 })
  }

  const { domains } = await request.json() as { domains?: unknown }
  if (!Array.isArray(domains) || domains.length > 1000) {
    return Response.json({ error: "domains 必须是不超过 1000 个的数组" }, { status: 400 })
  }
  const list = [...new Set(domains.filter((d): d is string => typeof d === "string").map(d => d.trim().toLowerCase()))]

  const [ip, subdomainCatchall] = await Promise.all([expectedIp(), configStore.get("SUBDOMAIN_CATCHALL")])
  const checkSubdomain = subdomainCatchall === "true"
  const results: DnsCheckResult[] = []
  const queue = [...list]
  await Promise.all(Array.from({ length: 20 }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      results.push(await checkDomain(d, ip, checkSubdomain))
    }
  }))

  return Response.json({ expectedIp: ip, results })
}
