import { createHmac } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  assertCanEmail,
  emailFooter,
  listUnsubscribeHeaders,
  signUnsubscribe,
  unsubscribeTokenMatches,
  unsubscribeUrl,
} from "@/lib/email/unsubscribe"

const SECRET = "fixture-secret-not-a-real-key"
const ENV_KEYS = [
  "EMAIL_UNSUBSCRIBE_SECRET",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "EMPIRE_HQ_SUPABASE_URL",
  "EMPIRE_HQ_SERVICE_ROLE_KEY",
]
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  vi.unstubAllGlobals()
})

function configure() {
  process.env.EMAIL_UNSUBSCRIBE_SECRET = SECRET
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fixture.supabase.co"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key"
}

describe("signed unsubscribe", () => {
  it("uses the shared HMAC (trimmed, lowercased, sha256 hex)", () => {
    configure()
    const expected = createHmac("sha256", SECRET).update("person@example.com").digest("hex")
    expect(signUnsubscribe("  Person@Example.COM ")).toBe(expected)
    expect(unsubscribeTokenMatches("person@example.com", expected)).toBe(true)
    expect(unsubscribeTokenMatches("other@example.com", expected)).toBe(false)
  })

  it("puts a signed link in the footer and RFC 8058 headers", () => {
    configure()
    const url = unsubscribeUrl("https://site.test", "a@b.co")
    expect(url).toMatch(/^https:\/\/site\.test\/unsubscribe\?e=a%40b\.co&t=[0-9a-f]{64}$/)
    expect(emailFooter("https://site.test", "a@b.co").html).toContain("/unsubscribe?e=")
    const headers = listUnsubscribeHeaders("https://site.test", "a@b.co")
    expect(headers["List-Unsubscribe"]).toContain("/api/unsubscribe?e=")
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click")
  })
})

describe("assertCanEmail fails closed", () => {
  it("refuses without the signing secret", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fixture.supabase.co"
    process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key"
    expect(await assertCanEmail("a@b.co")).toBe(false)
  })

  it("refuses without a suppression list", async () => {
    process.env.EMAIL_UNSUBSCRIBE_SECRET = SECRET
    expect(await assertCanEmail("a@b.co")).toBe(false)
  })

  it("refuses when the list lookup fails", async () => {
    configure()
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })))
    expect(await assertCanEmail("a@b.co")).toBe(false)
  })

  it("refuses a suppressed address and allows a clear one", async () => {
    configure()
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([{ email: "a@b.co" }])))
    expect(await assertCanEmail("a@b.co")).toBe(false)
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])))
    expect(await assertCanEmail("a@b.co")).toBe(true)
  })

  it("prefers the EMPIRE_HQ_* pair for the shared list", async () => {
    configure()
    process.env.EMPIRE_HQ_SUPABASE_URL = "https://hq.supabase.co"
    process.env.EMPIRE_HQ_SERVICE_ROLE_KEY = "hq-key"
    const fetchMock = vi.fn(async () => Response.json([]))
    vi.stubGlobal("fetch", fetchMock)
    expect(await assertCanEmail("a@b.co")).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url.startsWith("https://hq.supabase.co/rest/v1/email_suppressions")).toBe(true)
    expect((init.headers as Record<string, string>).apikey).toBe("hq-key")
  })
})
