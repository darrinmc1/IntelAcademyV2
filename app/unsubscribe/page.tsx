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

  async function submit() {
    const res = await fetch("/api/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, token }),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      setStatus("error")
      setMessage(data.error || "That link is not valid.")
      return
    }
    setStatus("done")
    setMessage("You are unsubscribed. We will not email that address.")
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-3xl font-bold tracking-tight">Unsubscribe</h1>
      <p className="mt-3 opacity-80">
        This stops email from {SITE_BRAND} to {email || "the address on the link"}.
      </p>
      {status === "idle" ? (
        <button
          type="button"
          onClick={submit}
          className="mt-6 rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white"
        >
          Unsubscribe
        </button>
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
