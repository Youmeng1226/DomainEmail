import { eq, isNull, or } from "drizzle-orm"
import { emails } from "@/lib/schema"
import { getUserRole } from "@/lib/auth"
import { ROLES } from "@/lib/permissions"

export async function isEmperor(userId: string | undefined) {
  if (!userId) return false
  try {
    return (await getUserRole(userId)) === ROLES.EMPEROR
  } catch {
    return false
  }
}

/** Mailboxes the user may read or delete: their own, plus catch-all temp mailboxes for the emperor. */
export async function accessibleEmailsCondition(userId: string | undefined) {
  if (await isEmperor(userId)) {
    return or(eq(emails.userId, userId!), isNull(emails.userId))
  }
  return eq(emails.userId, userId!)
}
