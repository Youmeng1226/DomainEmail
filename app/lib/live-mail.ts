import { createHash } from "crypto"
import { EventEmitter } from "events"

export interface LiveMail {
  id: string
  emailId: string
  address: string
  /** Mailbox owner; null for a catch-all temp mailbox. */
  userId: string | null
  fromAddress: string | null
  subject: string
  receivedAt: number
}

/** Shared by every route module in the Next.js process. */
const globalBus = globalThis as unknown as { __moemailLiveMail?: EventEmitter }
export const liveMailBus = globalBus.__moemailLiveMail ??= (() => {
  const bus = new EventEmitter()
  bus.setMaxListeners(0)
  return bus
})()

/** Shared secret for the SMTP process to publish into the Next.js process. */
export function liveMailToken() {
  return createHash("sha256").update(`${process.env.AUTH_SECRET || ""}:live-mail`).digest("hex")
}
