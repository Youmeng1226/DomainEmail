"use client"

import { useEffect, useRef, useState } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { CreateDialog } from "./create-dialog"
import { ShareDialog } from "./share-dialog"
import { Mail, RefreshCw, Search, Trash2, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useThrottle } from "@/hooks/use-throttle"
import { EMAIL_CONFIG } from "@/config"
import { useToast } from "@/components/ui/use-toast"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { ROLES } from "@/lib/permissions"
import { useUserRole } from "@/hooks/use-user-role"
import { useConfig } from "@/hooks/use-config"

interface Email {
  id: string
  address: string
  createdAt: number
  expiresAt: number
}

interface EmailListProps {
  onEmailSelect: (email: Email | null) => void
  selectedEmailId?: string
}

interface EmailResponse {
  emails: Email[]
  nextCursor: string | null
  total: number
  filteredTotal?: number
  domains?: { domain: string; count: number }[]
}

const ALL_DOMAINS = "__all__"

type Scope = "mine" | "temp"

export function EmailList({ onEmailSelect, selectedEmailId }: EmailListProps) {
  const { data: session } = useSession()
  const { config } = useConfig()
  const { role } = useUserRole()
  const t = useTranslations("emails.list")
  const tCommon = useTranslations("common.actions")
  const [emails, setEmails] = useState<Email[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [total, setTotal] = useState(0)
  const [emailToDelete, setEmailToDelete] = useState<Email | null>(null)
  const [domainFilter, setDomainFilter] = useState(ALL_DOMAINS)
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [filteredTotal, setFilteredTotal] = useState(0)
  const [domainOptions, setDomainOptions] = useState<{ domain: string; count: number }[]>([])
  const [scope, setScope] = useState<Scope>("mine")
  const filtersRef = useRef({ domain: ALL_DOMAINS, search: "", scope: "mine" as Scope })
  const requestIdRef = useRef(0)
  const { toast } = useToast()

  const fetchEmails = async (cursor?: string, replace = false) => {
    const requestId = ++requestIdRef.current
    try {
      const url = new URL("/api/emails", window.location.origin)
      if (cursor) {
        url.searchParams.set('cursor', cursor)
      }
      const { domain, search, scope } = filtersRef.current
      if (scope === "temp") url.searchParams.set('scope', 'temp')
      if (domain !== ALL_DOMAINS) url.searchParams.set('domain', domain)
      if (search) url.searchParams.set('search', search)
      const response = await fetch(url)
      const data = await response.json() as EmailResponse
      if (requestId !== requestIdRef.current) return

      setFilteredTotal(data.filteredTotal ?? data.total)
      if (data.domains) setDomainOptions(data.domains)

      if (replace) {
        setEmails(data.emails)
        setNextCursor(data.nextCursor)
        setTotal(data.total)
        return
      }

      if (!cursor) {
        const newEmails = data.emails
        const oldEmails = emails

        const lastDuplicateIndex = newEmails.findIndex(
          newEmail => oldEmails.some(oldEmail => oldEmail.id === newEmail.id)
        )

        if (lastDuplicateIndex === -1) {
          setEmails(newEmails)
          setNextCursor(data.nextCursor)
          setTotal(data.total)
          return
        }
        const uniqueNewEmails = newEmails.slice(0, lastDuplicateIndex)
        setEmails([...uniqueNewEmails, ...oldEmails])
        setTotal(data.total)
        return
      }
      setEmails(prev => [...prev, ...data.emails])
      setNextCursor(data.nextCursor)
      setTotal(data.total)
    } catch (error) {
      console.error("Failed to fetch emails:", error)
    } finally {
      setLoading(false)
      setRefreshing(false)
      setLoadingMore(false)
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    await fetchEmails()
  }

  const handleScroll = useThrottle((e: React.UIEvent<HTMLDivElement>) => {
    if (loadingMore) return

    const { scrollHeight, scrollTop, clientHeight } = e.currentTarget
    const threshold = clientHeight * 1.5
    const remainingScroll = scrollHeight - scrollTop

    if (remainingScroll <= threshold && nextCursor) {
      setLoadingMore(true)
      fetchEmails(nextCursor)
    }
  }, 200)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (session) fetchEmails()
  }, [session])

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const isFiltered = domainFilter !== ALL_DOMAINS || !!search

  useEffect(() => {
    const prev = filtersRef.current
    if (prev.domain === domainFilter && prev.search === search && prev.scope === scope) return
    filtersRef.current = { domain: domainFilter, search, scope }
    if (!session) return
    setLoading(true)
    setNextCursor(null)
    fetchEmails(undefined, true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domainFilter, search, scope])

  const handleScopeChange = (next: Scope) => {
    if (next === scope) return
    setScope(next)
    setDomainFilter(ALL_DOMAINS)
    setSearchInput("")
    setSearch("")
    setEmails([])
    setDomainOptions([])
    onEmailSelect(null)
  }

  const isTemp = scope === "temp"

  const handleDelete = async (email: Email) => {
    try {
      const response = await fetch(`/api/emails/${email.id}`, {
        method: "DELETE"
      })

      if (!response.ok) {
        const data = await response.json()
        toast({
          title: t("error"),
          description: (data as { error: string }).error,
          variant: "destructive"
        })
        return
      }

      setEmails(prev => prev.filter(e => e.id !== email.id))
      setTotal(prev => prev - 1)
      setFilteredTotal(prev => prev - 1)
      const deletedDomain = email.address.split("@")[1]?.toLowerCase()
      setDomainOptions(prev => prev
        .map(d => d.domain === deletedDomain ? { ...d, count: d.count - 1 } : d)
        .filter(d => d.count > 0))

      toast({
        title: t("success"),
        description: t("deleteSuccess")
      })
      
      if (selectedEmailId === email.id) {
        onEmailSelect(null)
      }
    } catch {
      toast({
        title: t("error"),
        description: t("deleteFailed"),
        variant: "destructive"
      })
    } finally {
      setEmailToDelete(null)
    }
  }

  if (!session) return null

  return (
    <>
      <div className="flex flex-col h-full">
        {role === ROLES.EMPEROR && (
          <div className="p-2 pb-0 flex gap-1">
            {(["mine", "temp"] as const).map(s => (
              <Button
                key={s}
                variant={scope === s ? "default" : "ghost"}
                size="sm"
                className="h-7 flex-1 text-xs"
                onClick={() => handleScopeChange(s)}
              >
                {s === "mine" ? t("tabMine") : t("tabTemp")}
              </Button>
            ))}
          </div>
        )}
        <div className="p-2 flex justify-between items-center border-b border-primary/20">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={handleRefresh}
              disabled={refreshing}
              className={cn("h-8 w-8", refreshing && "animate-spin")}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <span className="text-xs text-gray-500">
              {isTemp ? (
                t("tempCount", { count: total })
              ) : role === ROLES.EMPEROR ? (
                t("emailCountUnlimited", { count: total })
              ) : (
                t("emailCount", { count: total, max: config?.maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS })
              )}
            </span>
          </div>
          {!isTemp && <CreateDialog onEmailCreated={handleRefresh} />}
        </div>

        <div className="p-2 flex flex-col gap-2 border-b border-primary/20">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="h-8 pl-8 pr-8 text-sm"
            />
            {searchInput && (
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                onClick={() => setSearchInput("")}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Select value={domainFilter} onValueChange={setDomainFilter}>
              <SelectTrigger className="h-8 text-sm flex-1 min-w-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_DOMAINS}>{t("allDomains")}</SelectItem>
                {domainFilter !== ALL_DOMAINS && !domainOptions.some(d => d.domain === domainFilter) && (
                  <SelectItem value={domainFilter}>@{domainFilter} (0)</SelectItem>
                )}
                {domainOptions.map(d => (
                  <SelectItem key={d.domain} value={d.domain}>@{d.domain} ({d.count})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isFiltered && (
              <span className="text-xs text-gray-500 whitespace-nowrap">
                {t("filteredCount", { count: filteredTotal })}
              </span>
            )}
          </div>
        </div>
        
        <div className="flex-1 overflow-auto p-2" onScroll={handleScroll}>
          {loading ? (
            <div className="text-center text-sm text-gray-500">{t("loading")}</div>
          ) : emails.length > 0 ? (
            <div className="space-y-1">
              {emails.map(email => (
                <div
                  key={email.id}
                  className={cn("flex items-center gap-2 p-2 rounded cursor-pointer text-sm group",
                    "hover:bg-primary/5",
                    selectedEmailId === email.id && "bg-primary/10"
                  )}
                  onClick={() => onEmailSelect(email)}
                >
                  <Mail className="h-4 w-4 text-primary/60" />
                  <div className="truncate flex-1">
                    <div className="font-medium truncate">{email.address}</div>
                    <div className="text-xs text-gray-500">
                      {new Date(email.expiresAt).getFullYear() === 9999 ? (
                        t("permanent")
                      ) : (
                        `${t("expiresAt")}: ${new Date(email.expiresAt).toLocaleString()}`
                      )}
                    </div>
                  </div>
                  <div className="opacity-0 group-hover:opacity-100 flex gap-1" onClick={(e) => e.stopPropagation()}>
                    {!isTemp && <ShareDialog emailId={email.id} emailAddress={email.address} />}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={(e) => {
                        e.stopPropagation()
                        setEmailToDelete(email)
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
              {loadingMore && (
                <div className="text-center text-sm text-gray-500 py-2">
                  {t("loadingMore")}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center text-sm text-gray-500">
              {isFiltered ? t("noMatch") : isTemp ? t("noTempEmails") : t("noEmails")}
            </div>
          )}
        </div>
      </div>

      <AlertDialog open={!!emailToDelete} onOpenChange={() => setEmailToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteConfirm")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("deleteDescription", { email: emailToDelete?.address || "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              onClick={() => emailToDelete && handleDelete(emailToDelete)}
            >
              {tCommon("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
} 