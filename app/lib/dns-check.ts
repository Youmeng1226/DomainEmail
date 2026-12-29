import { promises as dns } from "dns"

export type DnsIssue = "nxdomain" | "mx_missing" | "mx_wrong" | "mx_extra" | "a_wrong" | "spf_missing" | "spf_invalid" | "sub_mx_missing"

export interface DnsCheckResult {
  domain: string
  status: "ok" | "warn" | "fail"
  a: string[]
  mx: string[]
  spf: string | null
  subMx: string[] | null
  issues: DnsIssue[]
}

const resolver = new dns.Resolver({ timeout: 3000, tries: 2 })
resolver.setServers(["8.8.8.8", "1.1.1.1"])

const FAIL_ISSUES: DnsIssue[] = ["nxdomain", "mx_missing", "mx_wrong"]

async function safe<T>(p: Promise<T>, fallback: T): Promise<{ value: T; notFound: boolean }> {
  try {
    return { value: await p, notFound: false }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { value: fallback, notFound: code === "ENOTFOUND" }
  }
}

export async function expectedIp(): Promise<string | null> {
  if (process.env.MAIL_SERVER_IP) return process.env.MAIL_SERVER_IP
  try {
    const host = new URL(process.env.NEXTAUTH_URL || "").hostname
    return (await resolver.resolve4(host))[0] ?? null
  } catch {
    return null
  }
}

export async function checkDomain(domain: string, ip: string | null, checkSubdomain = false): Promise<DnsCheckResult> {
  const subHost = `mxcheck-${Math.random().toString(36).slice(2, 8)}.${domain}`
  const [a, mx, txt, subMxRaw] = await Promise.all([
    safe(resolver.resolve4(domain), [] as string[]),
    safe(resolver.resolveMx(domain), [] as { exchange: string; priority: number }[]),
    safe(resolver.resolveTxt(domain), [] as string[][]),
    checkSubdomain
      ? safe(resolver.resolveMx(subHost), [] as { exchange: string; priority: number }[])
      : Promise.resolve(null),
  ])
  const issues: DnsIssue[] = []
  if (a.notFound && mx.notFound && txt.notFound) issues.push("nxdomain")

  const mxHosts = mx.value.sort((x, y) => x.priority - y.priority).map(m => m.exchange.toLowerCase())
  const mxIps = await Promise.all(mxHosts.map(h => safe(resolver.resolve4(h), [] as string[]).then(r => r.value)))
  if (!issues.length) {
    if (!mxHosts.length) issues.push("mx_missing")
    else if (ip && !mxIps.some(ips => ips.includes(ip))) issues.push("mx_wrong")
    else if (ip && mxIps.some(ips => !ips.includes(ip))) issues.push("mx_extra")
    if (ip && !a.value.includes(ip)) issues.push("a_wrong")
  }

  const subMx = subMxRaw ? subMxRaw.value.map(m => m.exchange.toLowerCase()) : null
  if (subMx && !issues.includes("nxdomain")) {
    const subIps = await Promise.all(subMx.map(h => safe(resolver.resolve4(h), [] as string[]).then(r => r.value)))
    if (!subMx.length || (ip && !subIps.some(ips => ips.includes(ip)))) issues.push("sub_mx_missing")
  }

  const spf = txt.value.map(parts => parts.join("")).find(r => r.toLowerCase().startsWith("v=spf1")) ?? null
  if (!issues.includes("nxdomain")) {
    if (!spf) issues.push("spf_missing")
    else if (!/\s[~?+-]?all$/i.test(spf.trim())) issues.push("spf_invalid")
  }

  return {
    domain,
    status: issues.some(i => FAIL_ISSUES.includes(i)) ? "fail" : issues.length ? "warn" : "ok",
    a: a.value,
    mx: mxHosts,
    spf,
    subMx,
    issues,
  }
}
