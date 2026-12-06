/**
 * The global do-not-email list, over Supabase REST (empire-hq
 * public.email_suppressions). Same approach as AI for SMB.
 *
 * Every function here either answers or throws. Nothing returns "probably not
 * suppressed", because a false negative sends mail to someone who opted out.
 * Callers treat a throw as "do not send" — see assertCanEmail.
 *
 * Scope (column added on empire-hq, default 'all'):
 *   marketing — stop offers and sales emails; lessons and helpful material still send
 *   all       — stop every email except transactional ones
 * A row with no scope (written by older code) counts as 'all'.
 *
 * A fresh signup form submit is fresh consent: liftSuppression deletes the row.
 * Nothing else may lift a suppression.
 *
 * This module does not create tables. It uses the list already on empire-hq.
 */

export type SuppressionScope = "marketing" | "all"

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase()
}

/**
 * The list lives on empire-hq. EMPIRE_HQ_SUPABASE_URL / EMPIRE_HQ_SERVICE_ROLE_KEY
 * win when set, so a site whose own NEXT_PUBLIC_SUPABASE_URL points at another
 * project still reads and writes the shared list. Both values of a pair must
 * come from the same project.
 */
function supabaseUrl(): string {
  const hq = process.env.EMPIRE_HQ_SUPABASE_URL?.trim()
  if (hq) return hq
  return process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || ""
}

function serviceKey(): string {
  if (process.env.EMPIRE_HQ_SUPABASE_URL?.trim()) {
    return process.env.EMPIRE_HQ_SERVICE_ROLE_KEY?.trim() || ""
  }
  return process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || ""
}

export function suppressionConfigured(): boolean {
  return Boolean(supabaseUrl() && serviceKey())
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: serviceKey(),
    Authorization: `Bearer ${serviceKey()}`,
    "Content-Type": "application/json",
    ...extra,
  }
}

function endpoint(path: string): string {
  return `${supabaseUrl().replace(/\/$/, "")}/rest/v1/${path}`
}

export function parseScope(value: unknown): SuppressionScope {
  return value === "marketing" ? "marketing" : "all"
}

/**
 * The address's suppression scope, or null when it is not suppressed.
 * Throws if the list cannot be read. Never guesses.
 */
export async function getSuppressionScope(email: string): Promise<SuppressionScope | null> {
  if (!suppressionConfigured()) {
    throw new Error("suppression list is not configured")
  }
  const key = normaliseEmail(email)
  const url = endpoint(
    `email_suppressions?email=eq.${encodeURIComponent(key)}&select=email,scope&limit=1`,
  )
  const res = await fetch(url, { headers: headers(), cache: "no-store" })
  if (!res.ok) {
    throw new Error(`suppression lookup failed: ${res.status}`)
  }
  const rows = (await res.json()) as unknown
  if (!Array.isArray(rows) || rows.length === 0) return null
  return parseScope((rows[0] as { scope?: unknown })?.scope)
}

/** True when the address has any suppression row. Throws if the list cannot be read. */
export async function isSuppressedDurable(email: string): Promise<boolean> {
  return (await getSuppressionScope(email)) !== null
}

/**
 * Adds or updates an address on the list. Throws unless the row is stored.
 * Defaults to 'all'. The latest choice wins.
 */
export async function suppressDurable(
  email: string,
  source = "unsubscribe-link",
  scope: SuppressionScope = "all",
): Promise<void> {
  if (!suppressionConfigured()) {
    throw new Error("suppression list is not configured")
  }
  const res = await fetch(endpoint("email_suppressions?on_conflict=email"), {
    method: "POST",
    headers: headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify([
      {
        email: normaliseEmail(email),
        suppressed_at: new Date().toISOString(),
        source,
        scope: parseScope(scope),
      },
    ]),
  })
  if (!res.ok) {
    throw new Error(`suppression write failed: ${res.status}`)
  }
}

/**
 * Removes an address from the list. Call this ONLY when the person has just
 * submitted their email through a signup or subscribe form (fresh consent).
 * Throws unless the delete succeeded.
 */
export async function liftSuppression(email: string): Promise<void> {
  if (!suppressionConfigured()) {
    throw new Error("suppression list is not configured")
  }
  const key = normaliseEmail(email)
  const res = await fetch(endpoint(`email_suppressions?email=eq.${encodeURIComponent(key)}`), {
    method: "DELETE",
    headers: headers({ Prefer: "return=minimal" }),
  })
  if (!res.ok) {
    throw new Error(`suppression lift failed: ${res.status}`)
  }
}

/**
 * Signup-form helper: lift any suppression because the person just opted in
 * again. Never throws; on failure the row stays and sends stay blocked (fail
 * closed), so the signup itself still succeeds.
 */
export async function liftSuppressionOnSignup(email: string): Promise<boolean> {
  if (!email || !suppressionConfigured()) return false
  try {
    await liftSuppression(email)
    return true
  } catch (error) {
    console.error(
      "[email] could not lift suppression on re-signup:",
      error instanceof Error ? error.message : error,
    )
    return false
  }
}
