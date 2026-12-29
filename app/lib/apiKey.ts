import { createDb } from "./db"
import { apiKeys } from "./schema"
import { eq, and, gt } from "drizzle-orm"
import type { User } from "next-auth"
import { auth } from "./auth"
import { headers } from "next/headers"
import { getClientIp, logAccess, shouldLogApiUse } from "./access-log"

async function getUserByApiKey(key: string, requestHeaders: Headers): Promise<User | null> {
  const db = createDb()
  const apiKey = await db.query.apiKeys.findFirst({
    where: and(
      eq(apiKeys.key, key),
      eq(apiKeys.enabled, true),
      gt(apiKeys.expiresAt, new Date())
    ),
    with: {
      user: true
    }
  })

  const ip = getClientIp(requestHeaders)
  if (shouldLogApiUse(apiKey?.id ?? `invalid:${key.slice(0, 8)}`, ip)) {
    await logAccess({
      event: apiKey ? "api_key" : "api_key_invalid",
      ip,
      userAgent: requestHeaders.get("user-agent"),
      username: apiKey?.user.username,
      userId: apiKey?.userId,
      apiKeyName: apiKey?.name,
    })
  }

  if (!apiKey) return null

  return apiKey.user
}



export const getUserId = async () => {
  const headersList = await headers()
  
  // Directly process API keys here instead of in middleware
  const apiKey = headersList.get("X-API-Key")
  if (apiKey) {
    const user = await getUserByApiKey(apiKey, headersList)
    if (user?.id) return user.id
  }

  const session = await auth()

  return session?.user.id
}
