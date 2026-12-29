"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Loader2, RefreshCw, ShieldCheck } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

interface AccessLog {
  id: number
  createdAt: string
  event: string
  ip: string
  userAgent: string | null
  username: string | null
  apiKeyName: string | null
}

const FILTERS: Record<string, string> = {
  all: "",
  login: "login_success,login_failed,login_blocked",
  failed: "login_failed,login_blocked,api_key_invalid",
  api: "api_key,api_key_invalid",
}

const EVENT_CLASS: Record<string, string> = {
  login_success: "text-green-600",
  login_failed: "text-red-500",
  login_blocked: "text-red-600 font-semibold",
  api_key: "text-blue-600",
  api_key_invalid: "text-amber-600",
}

export function AccessLogPanel() {
  const t = useTranslations("profile.accessLog")
  const [logs, setLogs] = useState<AccessLog[]>([])
  const [filter, setFilter] = useState("all")
  const [loading, setLoading] = useState(false)

  const fetchLogs = async (f = filter) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/access-logs?limit=200&events=${FILTERS[f]}`)
      if (res.ok) setLogs((await res.json() as { logs: AccessLog[] }).logs)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchLogs(filter)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter])

  return (
    <div className="bg-background rounded-lg border-2 border-primary/20 p-6">
      <div className="flex items-center gap-2 mb-2">
        <ShieldCheck className="w-5 h-5 text-primary" />
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <div className="ml-auto flex items-center gap-2">
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="h-8 w-32 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.keys(FILTERS).map(f => (
                <SelectItem key={f} value={f}>{t(`filter.${f}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" className="h-8" onClick={() => fetchLogs()} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground mb-4">{t("description")}</p>
      <div className="max-h-96 overflow-auto rounded-md border border-input">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted text-left">
            <tr>
              <th className="px-2 py-1.5 font-medium">{t("time")}</th>
              <th className="px-2 py-1.5 font-medium">{t("event")}</th>
              <th className="px-2 py-1.5 font-medium">{t("account")}</th>
              <th className="px-2 py-1.5 font-medium">IP</th>
            </tr>
          </thead>
          <tbody>
            {logs.map(log => (
              <tr key={log.id} className="border-t border-input" title={log.userAgent ?? ""}>
                <td className="px-2 py-1 whitespace-nowrap font-mono">{new Date(log.createdAt).toLocaleString()}</td>
                <td className={cn("px-2 py-1 whitespace-nowrap", EVENT_CLASS[log.event])}>{t(`events.${log.event}`)}</td>
                <td className="px-2 py-1 break-all">
                  {log.username ?? "-"}
                  {log.apiKeyName && <span className="text-muted-foreground"> · {log.apiKeyName}</span>}
                </td>
                <td className="px-2 py-1 font-mono whitespace-nowrap">{log.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && logs.length === 0 && (
          <div className="text-center text-xs text-muted-foreground py-6">{t("empty")}</div>
        )}
      </div>
    </div>
  )
}
