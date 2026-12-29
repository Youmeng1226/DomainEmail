type HeaderEntry = Record<string, string>

type HeaderMap = {
  get(name: string): unknown
}

type InboundHeaders = HeaderMap | readonly HeaderEntry[] | null | undefined

const SIMPLELOGIN_ENVELOPE_TO = "x-simplelogin-envelope-to"

function getSimpleLoginEnvelopeTo(headers: InboundHeaders): unknown {
  if (!headers) return undefined

  if (Array.isArray(headers)) {
    return headers.find(
      (header) => header.key.toLowerCase() === SIMPLELOGIN_ENVELOPE_TO,
    )?.value
  }

  return (headers as HeaderMap).get(SIMPLELOGIN_ENVELOPE_TO)
}

/**
 * Return the address the original sender used. SimpleLogin forwards to the
 * real mailbox at SMTP level, but preserves its alias in a custom header.
 */
export function resolveInboundToAddress(
  deliveryAddress: string,
  headers: InboundHeaders,
): string {
  const simpleLoginAddress = getSimpleLoginEnvelopeTo(headers)

  if (typeof simpleLoginAddress === "string") {
    const normalized = simpleLoginAddress.trim().toLowerCase()
    if (normalized.includes("@")) return normalized
  }

  return deliveryAddress.trim().toLowerCase()
}
