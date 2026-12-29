import assert from "node:assert/strict"
import test from "node:test"

import { resolveInboundToAddress } from "./inbound-address"

test("uses the SimpleLogin envelope recipient from mailparser headers", () => {
  const headers = new Map<string, unknown>([
    [
      "x-simplelogin-envelope-to",
      "simplelogin-newsletter.spotless019@simplelogin.com",
    ],
  ])

  assert.equal(
    resolveInboundToAddress("mail@wancesway.com", headers),
    "simplelogin-newsletter.spotless019@simplelogin.com",
  )
})

test("uses the SimpleLogin envelope recipient from PostalMime headers", () => {
  const headers = [
    {
      key: "X-SimpleLogin-Envelope-To",
      value: "Alias.Name@simplelogin.com",
    },
  ]

  assert.equal(
    resolveInboundToAddress("mail@wancesway.com", headers),
    "alias.name@simplelogin.com",
  )
})

test("falls back to the actual mailbox for ordinary email", () => {
  assert.equal(
    resolveInboundToAddress("Mail@Wancesway.com", new Map()),
    "mail@wancesway.com",
  )
})
