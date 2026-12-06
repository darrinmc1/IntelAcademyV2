"use client"

import { Suspense, useState } from "react"
import { useSearchParams } from "next/navigation"

const SITE_BRAND = "The Intel Analyst Academy"

function UnsubscribeForm() {
  const params = useSearchParams()
  const email = params.get("e") ?? ""
  const token = params.get("t") ?? ""
  const [status, setStatus] = useState<"idle" | "done" | "error">("idle")
  const [message, setMessage] = useState("")

  async function submit(scope: "marketing" | "all") {
    const res = await fetch("/api/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, token, scope }),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      setStatus("error")
      setMessage(data.error || "That link is not valid.")
      return
    }
    setStatus("done")
    setMessage(
      scope === "marketing"
        ? "Done. We will not send offers or sales emails to that address. Lessons and helpful material will still arrive."
        : "You are unsubscribed. We will not email that address again, apart from receipts and account notices.",
    )
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-3xl font-bold tracking-tight">Unsubscribe</h1>
      <p className="mt-3 opacity-80">
        Choose what {SITE_BRAND} stops sending to {email || "the address on the link"}. “Stop offers and sales emails” keeps lessons and helpful material coming.
      </p>
      {status === "idle" ? (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={() => submit("marketing")} className="rounded-lg px-4 py-3 text-sm font-semibold border border-current">
            Stop offers and sales emails
          </button>
          <button type="button" onClick={() => submit("all")} className="rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white">
            Stop all emails
          </button>
        </div>
      ) : (
        <p className={`mt-6 text-sm ${status === "error" ? "text-red-700" : ""}`}>{message}</p>
      )}
    </div>
  )
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={<div className="px-4 py-16 text-sm opacity-70">Loading</div>}>
      <UnsubscribeForm />
    </Suspense>
  )
}
