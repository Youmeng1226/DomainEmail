import { timingSafeEqual } from "crypto"
import { getUserId } from "@/lib/apiKey"
import { isEmperor } from "@/lib/email-access"
import { liveMailBus, liveMailToken, type LiveMail } from "@/lib/live-mail"

export const dynamic = "force-dynamic"

const HEARTBEAT = 25_000

/** Server-sent events: one `mail` event per received message the user can read. */
export async function GET(request: Request) {
  const userId = await getUserId()
  if (!userId) {
    return Response.json({ error: "未登录" }, { status: 401 })
  }
  const includeTemp = await isEmperor(userId)
  const encoder = new TextEncoder()
  let cleanup = () => {}

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }
      const onMail = (mail: LiveMail) => {
        if (mail.userId !== userId && !(includeTemp && mail.userId === null)) return
        const { userId: owner, ...rest } = mail
        send(`event: mail\ndata: ${JSON.stringify({ ...rest, temp: owner === null })}\n\n`)
      }
      const heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT)
      cleanup = () => {
        clearInterval(heartbeat)
        liveMailBus.off("mail", onMail)
      }
      liveMailBus.on("mail", onMail)
      request.signal.addEventListener("abort", () => {
        cleanup()
        try { controller.close() } catch {}
      })
      send("retry: 3000\n: connected\n\n")
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Content-Encoding": "none",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}

/** Internal: the SMTP process publishes newly saved messages here. */
export async function POST(request: Request) {
  const given = Buffer.from(request.headers.get("x-live-mail-token") || "")
  const expected = Buffer.from(liveMailToken())
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return Response.json({ error: "forbidden" }, { status: 403 })
  }
  const mails = await request.json() as LiveMail[]
  for (const mail of Array.isArray(mails) ? mails : []) {
    liveMailBus.emit("mail", mail)
  }
  return Response.json({ ok: true })
}
