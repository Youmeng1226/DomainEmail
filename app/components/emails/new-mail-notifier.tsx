"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Bell, BellOff, Mail, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface NewMail {
  id: string
  emailId: string
  address: string
  temp: boolean
  fromAddress: string | null
  subject: string
  receivedAt: number
}

const STORAGE_KEY = "moemail:live-notify"
const FALLBACK_INTERVAL = 30_000
const STAGGER = 400
const DISMISS_AFTER = 10_000
const MAX_VISIBLE = 6

export function useLiveNotify() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    setEnabled(localStorage.getItem(STORAGE_KEY) === "1")
  }, [])
  const toggle = useCallback(() => {
    setEnabled(prev => {
      localStorage.setItem(STORAGE_KEY, prev ? "0" : "1")
      return !prev
    })
  }, [])
  return { enabled, toggle }
}

export function LiveNotifyToggle({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) {
  const t = useTranslations("emails.layout")
  return (
    <Button
      variant={enabled ? "default" : "outline"}
      size="sm"
      className="h-7 shrink-0 text-xs"
      onClick={onToggle}
      title={enabled ? t("liveNotifyOn") : t("liveNotifyOff")}
    >
      {enabled ? <Bell className="h-3.5 w-3.5 mr-1" /> : <BellOff className="h-3.5 w-3.5 mr-1" />}
      {t("liveNotify")}
    </Button>
  )
}

export function NewMailNotifier({ enabled, onOpen }: { enabled: boolean; onOpen: (mail: NewMail) => void }) {
  const t = useTranslations("emails.layout")
  const [items, setItems] = useState<NewMail[]>([])
  const cursorRef = useRef<number | null>(null)
  const seenRef = useRef(new Set<string>())
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>())

  const later = (fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timersRef.current.delete(timer)
      fn()
    }, ms)
    timersRef.current.add(timer)
  }

  const dismiss = useCallback((id: string) => {
    setItems(prev => prev.filter(m => m.id !== id))
  }, [])

  useEffect(() => {
    const timers = timersRef.current
    if (!enabled) {
      cursorRef.current = null
      setItems([])
      return
    }

    let stopped = false

    const show = (mails: NewMail[]) => {
      const fresh = mails.filter(m => !seenRef.current.has(m.id))
      fresh.forEach((mail, i) => {
        seenRef.current.add(mail.id)
        cursorRef.current = Math.max(cursorRef.current ?? 0, mail.receivedAt)
        later(() => {
          setItems(prev => [...prev, mail].slice(-MAX_VISIBLE))
          later(() => dismiss(mail.id), DISMISS_AFTER)
        }, i * STAGGER)
      })
    }

    // Fills gaps (first connect sets the cursor; reconnects fetch what was missed).
    const catchUp = async () => {
      try {
        const since = cursorRef.current
        const res = await fetch(`/api/emails/recent${since ? `?since=${since}` : ""}`)
        if (!res.ok || stopped) return
        const data = await res.json() as { messages: NewMail[]; now: number }
        if (since === null) cursorRef.current = data.now
        else show(data.messages)
      } catch {
        // next reconnect or fallback tick retries
      }
    }

    const source = new EventSource("/api/emails/stream")
    source.addEventListener("open", () => { void catchUp() })
    source.addEventListener("mail", e => {
      try {
        show([JSON.parse((e as MessageEvent).data) as NewMail])
      } catch {}
    })
    const fallback = setInterval(() => {
      if (cursorRef.current !== null) void catchUp()
    }, FALLBACK_INTERVAL)

    return () => {
      stopped = true
      source.close()
      clearInterval(fallback)
      timers.forEach(clearTimeout)
      timers.clear()
    }
  }, [enabled, dismiss])

  if (!items.length) return null

  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2 w-[min(420px,calc(100vw-2rem))]">
      {items.map(mail => (
        <div
          key={mail.id}
          role="button"
          tabIndex={0}
          onClick={() => {
            onOpen(mail)
            dismiss(mail.id)
          }}
          onKeyDown={e => {
            if (e.key === "Enter") {
              onOpen(mail)
              dismiss(mail.id)
            }
          }}
          className={cn(
            "group relative cursor-pointer rounded-lg border-2 border-primary/30 bg-background shadow-lg p-3 pr-8",
            "hover:border-primary/60 transition-colors animate-in fade-in slide-in-from-top-4 duration-300"
          )}
        >
          <div className="flex items-center gap-2 text-xs text-primary">
            <Mail className="h-3.5 w-3.5 shrink-0" />
            <span className="font-medium">{t("newMail")}</span>
            <span className="truncate text-muted-foreground">
              {mail.address}{mail.temp ? ` · ${t("tempMailbox")}` : ""}
            </span>
          </div>
          <div className="mt-1 text-sm font-medium truncate">{mail.subject || t("noSubject")}</div>
          {mail.fromAddress && (
            <div className="text-xs text-muted-foreground truncate">{mail.fromAddress}</div>
          )}
          <button
            className="absolute top-2 right-2 text-muted-foreground hover:text-foreground"
            onClick={e => {
              e.stopPropagation()
              dismiss(mail.id)
            }}
            aria-label="close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
