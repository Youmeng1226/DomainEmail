"use client"

import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LayoutGrid, Search } from "lucide-react"
import { useCopy } from "@/hooks/use-copy"
import { useConfig } from "@/hooks/use-config"
import { cn } from "@/lib/utils"
import { EXPIRY_BORDER_CLASS, EXPIRY_TEXT_CLASS, expiryLevel } from "@/lib/domain-expiry"

export function DomainsDialog() {
  const t = useTranslations("emails.layout")
  const { config } = useConfig()
  const { copyToClipboard } = useCopy()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const [suffix, setSuffix] = useState("all")

  const domains = config?.emailDomainsArray ?? []
  const expiries = config?.emailDomainExpiries ?? {}
  const suffixes = useMemo(() => {
    const counts = new Map<string, number>()
    for (const d of domains) {
      const s = d.slice(d.lastIndexOf("."))
      counts.set(s, (counts.get(s) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [domains])
  const expiringCount = domains.filter(d => ["expired", "critical", "soon"].includes(expiryLevel(expiries[d]))).length
  const filtered = domains.filter(d => {
    if (suffix === "expiring") {
      if (!["expired", "critical", "soon"].includes(expiryLevel(expiries[d]))) return false
    } else if (suffix !== "all" && !d.endsWith(suffix)) return false
    const q = filter.trim().toLowerCase()
    return !q || d.toLowerCase().includes(q)
  })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 shrink-0 text-xs">
          <LayoutGrid className="h-3.5 w-3.5 mr-1" />
          {t("domainList")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("domainListTitle", { count: filtered.length })}</DialogTitle>
        </DialogHeader>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("domainSearch")}
              className="h-8 pl-8 text-sm"
            />
          </div>
          <Select value={suffix} onValueChange={setSuffix}>
            <SelectTrigger className="h-8 w-32 shrink-0 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("domainAllSuffixes", { count: domains.length })}</SelectItem>
              {expiringCount > 0 && (
                <SelectItem value="expiring">{t("domainExpiringFilter", { count: expiringCount })}</SelectItem>
              )}
              {suffixes.map(([s, n]) => (
                <SelectItem key={s} value={s}>{s} ({n})</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[60vh] overflow-auto">
          {filtered.map(domain => (
            <button
              key={domain}
              type="button"
              className={cn(
                "px-3 py-2 text-xs sm:text-sm font-mono border rounded hover:bg-primary/10 text-center break-all transition-colors",
                EXPIRY_BORDER_CLASS[expiryLevel(expiries[domain])]
              )}
              onClick={() => copyToClipboard(domain)}
            >
              {domain}
              {expiries[domain] && (
                <span className={cn("block text-[10px] font-normal mt-0.5", EXPIRY_TEXT_CLASS[expiryLevel(expiries[domain])])}>
                  {t("domainExpiry", { date: expiries[domain] })}
                </span>
              )}
            </button>
          ))}
        </div>
        {filtered.length === 0 && (
          <div className="text-center text-sm text-gray-500 py-4">
            {domains.length === 0 ? t("noDomains") : t("noDomainMatch")}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
