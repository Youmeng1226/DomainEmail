"use client"

import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Settings } from "lucide-react"
import { useToast } from "@/components/ui/use-toast"
import { useState, useEffect } from "react"
import { Role, ROLES } from "@/lib/permissions"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { EXPIRY_BORDER_CLASS, EXPIRY_TEXT_CLASS, daysUntil, expiryLevel, normalizeDate } from "@/lib/domain-expiry"
import type { DnsCheckResult } from "@/lib/dns-check"
import { parseEmailDomains } from "@/lib/email-domains"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Eye, EyeOff, Loader2, Plus, SearchCheck, X } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { EMAIL_CONFIG } from "@/config"

const TEMP_RETENTION_OPTIONS = [0, 1, 6, 24, 72, 168, 720]
const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i

export function WebsiteConfigPanel() {
  const t = useTranslations("profile.website")
  const tCard = useTranslations("profile.card")
  const [defaultRole, setDefaultRole] = useState<string>("")
  const [emailDomains, setEmailDomains] = useState<string[]>([])
  const [newDomain, setNewDomain] = useState("")
  const [domainError, setDomainError] = useState("")
  const [domainExpiries, setDomainExpiries] = useState<Record<string, string>>({})
  const [adminContact, setAdminContact] = useState<string>("")
  const [maxEmails, setMaxEmails] = useState<string>(EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString())
  const [turnstileEnabled, setTurnstileEnabled] = useState(false)
  const [turnstileSiteKey, setTurnstileSiteKey] = useState("")
  const [turnstileSecretKey, setTurnstileSecretKey] = useState("")
  const [showSecretKey, setShowSecretKey] = useState(false)
  const [tempRetention, setTempRetention] = useState("0")
  const [subdomainCatchall, setSubdomainCatchall] = useState(false)
  const [loading, setLoading] = useState(false)
  const [dnsResults, setDnsResults] = useState<Record<string, DnsCheckResult>>({})
  const [dnsChecking, setDnsChecking] = useState(false)
  const [domainFilter, setDomainFilter] = useState<"all" | "dns" | "expiring">("all")
  const { toast } = useToast()


  useEffect(() => {
    fetchConfig()
  }, [])

  const fetchConfig = async () => {
    const res = await fetch("/api/config")
    if (res.ok) {
      const data = await res.json() as { 
        defaultRole: Exclude<Role, typeof ROLES.EMPEROR>,
        emailDomains: string,
        adminContact: string,
        maxEmails: string,
        tempEmailRetentionHours?: string,
        subdomainCatchall?: boolean,
        emailDomainExpiries?: Record<string, string>,
        turnstile?: {
          enabled: boolean,
          siteKey: string,
          secretKey?: string
        }
      }
      setDefaultRole(data.defaultRole)
      setEmailDomains(parseEmailDomains(data.emailDomains))
      setDomainExpiries(data.emailDomainExpiries || {})
      setAdminContact(data.adminContact)
      setMaxEmails(data.maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString())
      setTempRetention(data.tempEmailRetentionHours || "0")
      setSubdomainCatchall(Boolean(data.subdomainCatchall))
      setTurnstileEnabled(Boolean(data.turnstile?.enabled))
      setTurnstileSiteKey(data.turnstile?.siteKey ?? "")
      setTurnstileSecretKey(data.turnstile?.secretKey ?? "")
    }
  }

  const handleSave = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          defaultRole, 
          emailDomains: emailDomains.join(","),
          emailDomainExpiries: Object.fromEntries(
            emailDomains.filter(d => domainExpiries[d]).map(d => [d, domainExpiries[d]])
          ),
          adminContact,
          maxEmails: maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString(),
          tempEmailRetentionHours: tempRetention,
          subdomainCatchall,
          turnstile: {
            enabled: turnstileEnabled,
            siteKey: turnstileSiteKey,
            secretKey: turnstileSecretKey
          }
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null) as { error?: string } | null
        throw new Error(data?.error || t("saveFailed"))
      }
      toast({
        title: t("saveSuccess"),
        description: t("saveSuccess"),
      })
    } catch (error) {
      toast({
        title: t("saveFailed"),
        description: error instanceof Error ? error.message : t("saveFailed"),
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  /** Accepts "a.com b.com" or one "domain date" per line; a date applies to the domain before it. */
  const addDomains = () => {
    const tokens = newDomain.split(/[\s,;，；]+/).map(s => s.trim().toLowerCase()).filter(Boolean)
    if (!tokens.length) return
    const valid: string[] = []
    const invalid: string[] = []
    const dates: Record<string, string> = {}
    let last: string | null = null
    for (const token of tokens) {
      const date = normalizeDate(token)
      if (date) {
        if (last) dates[last] = date
        else invalid.push(token)
        last = null
      } else if (DOMAIN_RE.test(token)) {
        valid.push(token)
        last = token
      } else {
        invalid.push(token)
        last = null
      }
    }
    setEmailDomains(prev => {
      const seen = new Set(prev)
      return [...prev, ...[...new Set(valid)].filter(p => !seen.has(p))]
    })
    setDomainExpiries(prev => ({ ...prev, ...dates }))
    setDomainError(invalid.length ? t("invalidDomains", { domains: invalid.join(", ") }) : "")
    setNewDomain(invalid.join("\n"))
  }

  const checkDns = async () => {
    setDnsChecking(true)
    try {
      const res = await fetch("/api/config/dns-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domains: emailDomains }),
      })
      const data = await res.json() as { results?: DnsCheckResult[]; error?: string }
      if (!res.ok || !data.results) throw new Error(data.error || t("dnsCheckFailed"))
      setDnsResults(Object.fromEntries(data.results.map(r => [r.domain, r])))
      setDomainFilter(data.results.some(r => r.status !== "ok") ? "dns" : "all")
    } catch (error) {
      toast({
        title: t("dnsCheckFailed"),
        description: error instanceof Error ? error.message : t("dnsCheckFailed"),
        variant: "destructive",
      })
    } finally {
      setDnsChecking(false)
    }
  }

  const isExpiring = (d: string) => ["expired", "critical", "soon"].includes(expiryLevel(domainExpiries[d]))
  const expiringDomains = emailDomains.filter(isExpiring)
  const dnsList = Object.values(dnsResults).filter(r => emailDomains.includes(r.domain))
  const dnsCounts = {
    ok: dnsList.filter(r => r.status === "ok").length,
    warn: dnsList.filter(r => r.status === "warn").length,
    fail: dnsList.filter(r => r.status === "fail").length,
  }
  const visibleDomains = emailDomains.filter(d => {
    if (domainFilter === "dns") return dnsResults[d] && dnsResults[d].status !== "ok"
    if (domainFilter === "expiring") return isExpiring(d)
    return true
  })
  const dnsTitle = (r: DnsCheckResult) => [
    ...r.issues.map(i => t(`dnsIssue.${i}`)),
    `A: ${r.a.join(", ") || "-"}`,
    `MX: ${r.mx.join(", ") || "-"}`,
    `SPF: ${r.spf || "-"}`,
    ...(r.subMx ? [`*.MX: ${r.subMx.join(", ") || "-"}`] : []),
  ].join("\n")

  const removeDomain = (d: string) => {
    setEmailDomains(prev => prev.filter(x => x !== d))
    setDomainExpiries(prev => {
      const next = { ...prev }
      delete next[d]
      return next
    })
  }

  const setExpiry = (d: string, v: string) => {
    setDomainExpiries(prev => {
      const next = { ...prev }
      if (v) next[d] = v
      else delete next[d]
      return next
    })
  }

  return (
    <div className="bg-background rounded-lg border-2 border-primary/20 p-6">
      <div className="flex items-center gap-2 mb-6">
        <Settings className="w-5 h-5 text-primary" />
        <h2 className="text-lg font-semibold">{t("title")}</h2>
      </div>

      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <span className="text-sm">{t("defaultRole")}:</span>
          <Select value={defaultRole} onValueChange={setDefaultRole}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ROLES.DUKE}>{tCard("roles.DUKE")}</SelectItem>
              <SelectItem value={ROLES.KNIGHT}>{tCard("roles.KNIGHT")}</SelectItem>
              <SelectItem value={ROLES.CIVILIAN}>{tCard("roles.CIVILIAN")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-start gap-4">
          <span className="text-sm pt-2">{t("emailDomains")}:</span>
          <div className="flex-1 space-y-2">
            <div className="flex gap-2 items-start">
              <Textarea
                value={newDomain}
                onChange={(e) => { setNewDomain(e.target.value); setDomainError("") }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addDomains() } }}
                placeholder={t("emailDomainsPlaceholder")}
                rows={3}
                className="font-mono text-xs min-h-[72px]"
              />
              <Button type="button" variant="outline" onClick={addDomains} className="shrink-0">
                <Plus className="h-4 w-4 mr-1" />
                {t("addDomain")}
              </Button>
            </div>
            {domainError && <p className="text-xs text-destructive">{domainError}</p>}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={checkDns} disabled={dnsChecking || !emailDomains.length}>
                {dnsChecking ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <SearchCheck className="h-3.5 w-3.5 mr-1" />}
                {dnsChecking ? t("dnsChecking") : t("dnsCheck")}
              </Button>
              {dnsList.length > 0 && (
                <span className="text-muted-foreground">
                  {t("dnsSummary", dnsCounts)}
                </span>
              )}
              {expiringDomains.length > 0 && (
                <span className="text-red-500">{t("expiringSummary", { count: expiringDomains.length })}</span>
              )}
              <Select value={domainFilter} onValueChange={(v) => setDomainFilter(v as typeof domainFilter)}>
                <SelectTrigger className="h-7 w-36 text-xs ml-auto">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filterAll")}</SelectItem>
                  <SelectItem value="dns" disabled={!dnsList.length}>{t("filterDnsProblems")}</SelectItem>
                  <SelectItem value="expiring">{t("filterExpiring")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5 max-h-80 overflow-auto rounded-md border border-input p-2">
              {visibleDomains.map(d => (
                <div
                  key={d}
                  className={cn("flex items-center gap-2 rounded-md border px-2 py-1", EXPIRY_BORDER_CLASS[expiryLevel(domainExpiries[d])])}
                >
                  {dnsResults[d] && (
                    <span
                      className={cn(
                        "h-2 w-2 rounded-full shrink-0",
                        dnsResults[d].status === "ok" ? "bg-green-500" : dnsResults[d].status === "warn" ? "bg-amber-500" : "bg-red-500"
                      )}
                      title={dnsTitle(dnsResults[d])}
                    />
                  )}
                  <span className="min-w-0 truncate text-xs font-mono" title={dnsResults[d] ? dnsTitle(dnsResults[d]) : d}>{d}</span>
                  <span className="flex-1 min-w-0 truncate text-[10px] text-muted-foreground">
                    {dnsResults[d]?.issues.map(i => t(`dnsIssue.${i}`)).join("；")}
                  </span>
                  {domainExpiries[d] && expiryLevel(domainExpiries[d]) !== "ok" && (
                    <span className={cn("text-[10px] shrink-0", EXPIRY_TEXT_CLASS[expiryLevel(domainExpiries[d])])}>
                      {daysUntil(domainExpiries[d]) < 0 ? t("expired") : t("expiresInDays", { days: daysUntil(domainExpiries[d]) })}
                    </span>
                  )}
                  <Input
                    type="date"
                    value={domainExpiries[d] || ""}
                    onChange={(e) => setExpiry(d, e.target.value)}
                    className="h-7 w-36 text-xs shrink-0"
                    title={t("expiryDate")}
                  />
                  <button
                    type="button"
                    onClick={() => removeDomain(d)}
                    className="text-muted-foreground hover:text-destructive transition-colors shrink-0"
                    aria-label={`Remove ${d}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {emailDomains.length === 0 && (
                <span className="text-xs text-muted-foreground py-1">{t("emailDomainsEmpty")}</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("emailDomainsCount", { count: emailDomains.length })} · {t("emailDomainsHint")}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm">{t("adminContact")}:</span>
          <div className="flex-1">
            <Input 
              value={adminContact}
              onChange={(e) => setAdminContact(e.target.value)}
              placeholder={t("adminContactPlaceholder")}
            />
          </div>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm">{t("maxEmails")}:</span>
          <div className="flex-1">
            <Input 
              type="number"
              min="1"
              max="100"
              value={maxEmails}
              onChange={(e) => setMaxEmails(e.target.value)}
              placeholder={`${EMAIL_CONFIG.MAX_ACTIVE_EMAILS}`}
            />
          </div>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm">{t("tempRetention")}:</span>
          <Select value={tempRetention} onValueChange={setTempRetention}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!TEMP_RETENTION_OPTIONS.includes(Number(tempRetention)) && (
                <SelectItem value={tempRetention}>{t("tempRetentionHours", { count: Number(tempRetention) })}</SelectItem>
              )}
              {TEMP_RETENTION_OPTIONS.map(h => (
                <SelectItem key={h} value={String(h)}>
                  {h === 0
                    ? t("tempRetentionNever")
                    : h % 24 === 0
                      ? t("tempRetentionDays", { count: h / 24 })
                      : t("tempRetentionHours", { count: h })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="subdomain-catchall" className="text-sm">
              {t("subdomainCatchall")}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("subdomainCatchallDescription")}
            </p>
          </div>
          <Switch
            id="subdomain-catchall"
            checked={subdomainCatchall}
            onCheckedChange={setSubdomainCatchall}
          />
        </div>

        <div className="space-y-4 rounded-lg border border-dashed border-primary/40 p-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <Label htmlFor="turnstile-enabled" className="text-sm font-medium">
                {t("turnstile.enable")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t("turnstile.enableDescription")}
              </p>
            </div>
            <Switch
              id="turnstile-enabled"
              checked={turnstileEnabled}
              onCheckedChange={setTurnstileEnabled}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="turnstile-site-key" className="text-sm font-medium">
              {t("turnstile.siteKey")}
            </Label>
            <Input
              id="turnstile-site-key"
              value={turnstileSiteKey}
              onChange={(e) => setTurnstileSiteKey(e.target.value)}
              placeholder={t("turnstile.siteKeyPlaceholder")}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="turnstile-secret-key" className="text-sm font-medium">
              {t("turnstile.secretKey")}
            </Label>
            <div className="relative">
              <Input
                id="turnstile-secret-key"
                type={showSecretKey ? "text" : "password"}
                value={turnstileSecretKey}
                onChange={(e) => setTurnstileSecretKey(e.target.value)}
                placeholder={t("turnstile.secretKeyPlaceholder")}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                onClick={() => setShowSecretKey((prev) => !prev)}
              >
                {showSecretKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("turnstile.secretKeyDescription")}
            </p>
          </div>
        </div>

        <Button 
          onClick={handleSave}
          disabled={loading}
          className="w-full"
        >
          {t("save")}
        </Button>
      </div>
    </div>
  )
} 
