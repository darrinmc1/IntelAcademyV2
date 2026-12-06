import { createHmac, timingSafeEqual } from "node:crypto"
import {
  getSuppressionScope,
  normaliseEmail,
  suppressionConfigured,
  type SuppressionScope,
} from "@/lib/email/suppression"

export const SITE_BRAND = "The Intel Analyst Academy"
export const DEFAULT_ORIGIN = "https://theintelanalystacademy.com"
export const DEFAULT_FROM = "The Intel Analyst Academy <intel@send.ttpn.com.au>"
/** Contact form path. No inbox address is published. */
export const CONTACT_PATH = "/contact"

const PREVIEW_KEY = "intel-preview-unsubscribe"

export function siteOrigin(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (explicit) return explicit.replace(/\/$/, "")
  const domain = process.env.NEXT_PUBLIC_SITE_DOMAIN?.trim()
  if (domain) return `https://${domain.replace(/^https?:\/\//, "").replace(/\/$/, "")}`
  return DEFAULT_ORIGIN
}

/**
 * From header: the site brand, or TTPN Admin, never a person's name.
 * A configured RESEND_FROM is used only when it is not a placeholder and does
 * not contain a personal name we must not send as.
 */
export function brandedFrom(): string {
  const raw =
    process.env.RESEND_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.RESEND_FROM_EMAIL?.trim()
  if (
    raw &&
    !/@example\.(com|org|net)\b/i.test(raw) &&
    !/\bdarrin\b/i.test(raw)
  ) {
    return raw
  }
  return DEFAULT_FROM
}

export function unsubscribeSecret(): string {
  return process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim() || PREVIEW_KEY
}

export function signingSecretReady(): boolean {
  return Boolean(process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim())
}

export function signUnsubscribe(email: string): string {
  return createHmac("sha256", unsubscribeSecret()).update(normaliseEmail(email)).digest("hex")
}

export function unsubscribeTokenMatches(email: string, token: string): boolean {
  const expected = signUnsubscribe(email)
  const given = Buffer.from(token)
  const wanted = Buffer.from(expected)
  if (given.length !== wanted.length) return false
  return timingSafeEqual(given, wanted)
}

export function unsubscribeUrl(origin: string, email: string): string {
  const params = new URLSearchParams({
    e: normaliseEmail(email),
    t: signUnsubscribe(email),
  })
  return `${origin.replace(/\/$/, "")}/unsubscribe?${params.toString()}`
}

export function oneClickUnsubscribeUrl(origin: string, email: string): string {
  const params = new URLSearchParams({
    e: normaliseEmail(email),
    t: signUnsubscribe(email),
  })
  return `${origin.replace(/\/$/, "")}/api/unsubscribe?${params.toString()}`
}

export function listUnsubscribeHeaders(origin: string, email: string): Record<string, string> {
  const url = oneClickUnsubscribeUrl(origin, email)
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}

export function emailFooter(origin: string, email: string): { text: string; html: string } {
  const url = unsubscribeUrl(origin, email)
  return {
    text: `\n\nUnsubscribe: ${url}\n${SITE_BRAND} is run by TTPN Pty Ltd.`,
    html: `<p style="margin-top:24px;font-size:12px;color:#64748b">Unsubscribe: <a href="${escapeHtml(url)}">unsubscribe</a><br>${escapeHtml(SITE_BRAND)} is run by TTPN Pty Ltd.</p>`,
  }
}

/**
 * What kind of email this is. It decides which unsubscribe choice blocks it.
 *   transactional  receipts, password/PIN resets, course access, account notices. Always sends.
 *   helpful        lessons, welcome, content newsletters. Blocked only by scope 'all'.
 *   marketing      offers, sales, launch promos. Blocked by either scope.
 * Every non-transactional email must carry emailFooter and listUnsubscribeHeaders.
 */
export type EmailCategory = "transactional" | "helpful" | "marketing"

export function categoryBlocked(category: EmailCategory, scope: SuppressionScope | null): boolean {
  if (category === "transactional" || scope === null) return false
  if (category === "marketing") return true
  return scope === "all"
}

/**
 * The gate every visitor-facing send goes through. Fails closed.
 * Transactional mail always sends. For anything else, if the global list
 * cannot be read, or the signing secret is missing so a working unsubscribe
 * link cannot be made, nothing is sent.
 */
export async function assertCanEmail(email: string, category: EmailCategory): Promise<boolean> {
  if (!email) return false
  if (category === "transactional") return true
  if (!signingSecretReady()) {
    console.error("[email] EMAIL_UNSUBSCRIBE_SECRET is not set, refusing to send")
    return false
  }
  if (!suppressionConfigured()) {
    console.error("[email] no durable suppression list configured, refusing to send")
    return false
  }
  try {
    const scope = await getSuppressionScope(email)
    if (categoryBlocked(category, scope)) return false
  } catch (error) {
    console.error(
      "[email] suppression list unreachable, refusing to send:",
      error instanceof Error ? error.message : error,
    )
    return false
  }
  return true
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

export function cleanEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim()
  if (!email || email.length > 254) return null
  if (!/^[^\s@<>"',;:()\[\]]+@[^\s@<>"',;:()\[\]]+\.[^\s@<>"',;:()\[\]]+$/.test(email)) return null
  return normaliseEmail(email)
}
