export function parseEmailDomains(value: string | null | undefined): string[] {
  if (!value) return []
  const domains = value
    .split(/[\s,，;；]+/)
    .map(d => d.trim().replace(/^@+/, "").toLowerCase())
    .filter(Boolean)
  return Array.from(new Set(domains))
}

/** True if domain is configured, or (when allowSubdomains) is a subdomain of one. */
export function isAcceptedDomain(domain: string, configured: Iterable<string>, allowSubdomains: boolean): boolean {
  const d = domain.trim().toLowerCase()
  for (const c of configured) {
    if (d === c || (allowSubdomains && d.endsWith(`.${c}`))) return true
  }
  return false
}
