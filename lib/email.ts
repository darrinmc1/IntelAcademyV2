// lib/email.ts - Resend transactional send
//
// Every send to a visitor goes through assertCanEmail (fails closed: no
// signing secret, no readable global suppression list, or a suppressed
// address means nothing is sent) and carries a signed unsubscribe link plus
// RFC 8058 List-Unsubscribe headers. Admin notifications go only to
// NOTIFY_EMAIL (the owner inbox) and are not gated.
//
// The PIN reset email is the one visitor send that is not gated: it is a
// security message the person just asked for, and blocking it would lock a
// suppressed member out of their account. It still never carries marketing.

import { Resend } from "resend";
import {
  SITE_BRAND,
  assertCanEmail,
  type EmailCategory,
  brandedFrom,
  emailFooter,
  escapeHtml,
  listUnsubscribeHeaders,
  siteOrigin,
} from "@/lib/email/unsubscribe";

const apiKey = process.env.RESEND_API_KEY;
const REPLY_TO = process.env.RESEND_REPLY_TO?.trim() || undefined;
const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME ?? SITE_BRAND;
const NOTIFY = process.env.NOTIFY_EMAIL;

const resend = apiKey ? new Resend(apiKey) : null;

type SendResult = { ok: true } | { ok: false; reason: string };

async function send(
  to: string | string[],
  subject: string,
  html: string,
  extra: { text?: string; headers?: Record<string, string> } = {}
): Promise<SendResult> {
  if (!resend) {
    console.warn("[email] RESEND_API_KEY not set - skipping send", { subject });
    return { ok: false, reason: "resend_not_configured" };
  }
  const from = brandedFrom();
  const { data, error } = await resend.emails.send({
    from,
    to,
    subject,
    html,
    ...(extra.text ? { text: extra.text } : {}),
    ...(extra.headers ? { headers: extra.headers } : {}),
    ...(REPLY_TO ? { replyTo: REPLY_TO } : {}),
  });
  if (error) {
    console.error("[email] send failed", { subject, error });
    return { ok: false, reason: error.name ?? "send_error" };
  }
  console.log("[email] sent", { subject, id: data?.id });
  return { ok: true };
}

/**
 * Gate + footer + headers for one visitor address.
 * category: transactional always sends; helpful is blocked by a stop-all;
 * marketing is blocked by either unsubscribe choice.
 */
async function sendToVisitor(
  to: string,
  subject: string,
  bodyHtml: string,
  bodyText: string,
  category: EmailCategory
): Promise<SendResult> {
  const allowed = await assertCanEmail(to, category);
  if (!allowed) return { ok: false, reason: "suppressed_or_unconfigured" };
  const origin = siteOrigin();
  const footer = emailFooter(origin, to);
  const html = bodyHtml.replace("<!--FOOTER-->", footer.html);
  return send(to, subject, html, {
    text: `${bodyText}${footer.text}`,
    headers: listUnsubscribeHeaders(origin, to),
  });
}

export async function sendWelcome(args: { email: string; name?: string }) {
  const subject = `Welcome to ${SITE_NAME}`;
  const greeting = args.name ? `Hi ${args.name},` : "Hi there,";
  const body =
    "Thanks for signing up. You'll be the first to know about new modules, updates, and early-access features.";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #2E4A7C;">Welcome to ${escapeHtml(SITE_NAME)}</h2>
      <p>${escapeHtml(greeting)}</p>
      <p>${escapeHtml(body)}</p>
      <p>If this wasn't you, use the unsubscribe link below and you won't hear from us again.</p>
      <p style="margin-top: 32px; color: #888; font-size: 14px;">- The ${escapeHtml(SITE_NAME)} team</p>
      <!--FOOTER-->
    </div>
  `;
  const text = `${greeting}\n\n${body}\n\nIf this wasn't you, use the unsubscribe link below.`;
  return sendToVisitor(args.email, subject, html, text, "helpful");
}

export async function sendAdminNotification(args: {
  kind: "subscribe" | "feedback";
  payload: Record<string, unknown>;
}) {
  if (!NOTIFY) {
    console.warn("[email] NOTIFY_EMAIL not set - skipping admin notification", {
      kind: args.kind,
    });
    return { ok: false as const, reason: "notify_email_not_set" };
  }
  const subject =
    args.kind === "subscribe"
      ? `[${SITE_NAME}] New subscriber`
      : `[${SITE_NAME}] New feedback`;
  const rows = Object.entries(args.payload)
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px;color:#666;">${k}</td><td style="padding:4px 12px;"><code>${String(v)}</code></td></tr>`
    )
    .join("");
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px;">
      <h3 style="color:#2E4A7C;">${subject}</h3>
      <table style="border-collapse:collapse;">${rows}</table>
    </div>
  `;
  return send(NOTIFY, subject, html);
}

export async function sendTopicRequestEmail(
  email: string,
  topic: string,
  description: string
) {
  if (!NOTIFY) {
    console.warn("[email] NOTIFY_EMAIL not set - skipping topic request email");
    return { ok: false as const, reason: "notify_email_not_set" };
  }
  const subject = "[" + SITE_NAME + "] New Topic Request: " + topic;
  const html = "<h3>" + subject + "</h3><p>From: " + email + "</p><p>Topic: " + topic + "</p><p>" + description + "</p>";
  return send(NOTIFY, subject, html);
}

// ---------------------------------------------------------------------------
// Content review workflow notifications
// ---------------------------------------------------------------------------

function shell(title: string, body: string) {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
      <h2 style="color:#2E4A7C;">${title}</h2>
      ${body}
      <p style="margin-top:32px;color:#888;font-size:14px;">- ${SITE_NAME}</p>
      <!--FOOTER-->
    </div>
  `;
}

/** Sent to the admin/reviewer inbox when an editor submits content. */
export async function sendReviewSubmitted(args: {
  contentTitle: string;
  editorName: string;
  submissionId: string;
}) {
  if (!NOTIFY) {
    console.warn("[email] NOTIFY_EMAIL not set - skipping review-submitted email");
    return { ok: false as const, reason: "notify_email_not_set" };
  }
  const subject = `[${SITE_NAME}] Review needed: ${args.contentTitle}`;
  const html = shell(
    "New content awaiting review",
    `<p><strong>${args.editorName}</strong> submitted "<strong>${args.contentTitle}</strong>" for review.</p>
     <p>Open the reviews dashboard to approve or reject it.</p>`
  ).replace("<!--FOOTER-->", "");
  return send(NOTIFY, subject, html);
}

/** Sent to the editor when their content is approved and published. */
export async function sendReviewApproved(args: {
  to: string;
  contentTitle: string;
  reviewerName: string;
  comments?: string;
}) {
  const subject = `[${SITE_NAME}] Approved: ${args.contentTitle}`;
  const note = args.comments
    ? `<p style="color:#444;">Reviewer note: ${args.comments}</p>`
    : "";
  const html = shell(
    "Your content is live ✅",
    `<p>"<strong>${args.contentTitle}</strong>" was approved by ${args.reviewerName} and is now published.</p>${note}`
  );
  const text = `"${args.contentTitle}" was approved by ${args.reviewerName} and is now published.`;
  return sendToVisitor(args.to, subject, html, text, "transactional");
}

/** Sent to the editor when their content is rejected. */
export async function sendReviewRejected(args: {
  to: string;
  contentTitle: string;
  reviewerName: string;
  feedback: string;
}) {
  const subject = `[${SITE_NAME}] Changes requested: ${args.contentTitle}`;
  const html = shell(
    "Changes requested",
    `<p>"<strong>${args.contentTitle}</strong>" was reviewed by ${args.reviewerName} and needs revisions before it can go live.</p>
     <p style="background:#f6f6f6;border-left:3px solid #2E4A7C;padding:12px;"><strong>Feedback:</strong><br/>${args.feedback}</p>
     <p>Edit and resubmit when ready.</p>`
  );
  const text = `"${args.contentTitle}" needs revisions before it can go live.\n\nFeedback: ${args.feedback}`;
  return sendToVisitor(args.to, subject, html, text, "transactional");
}

/** Sent to a user who requested a 4-digit PIN reset. Link expires in 1 hour. */
export async function sendPinResetEmail(
  email: string,
  codename: string,
  resetUrl: string
) {
  const subject = `Reset your ${SITE_NAME} PIN`;
  const html = shell(
    "PIN reset requested",
    `<p>Agent <strong>${codename}</strong>,</p>
     <p>Click below to set a new 4-digit PIN. This link expires in 1 hour.</p>
     <p style="text-align:center;margin:28px 0;">
       <a href="${resetUrl}" style="background:#2E4A7C;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:bold;display:inline-block;">Reset your PIN</a>
     </p>
     <p style="font-size:12px;color:#666;">Or paste this link into your browser:<br/>${resetUrl}</p>
     <p style="font-size:12px;color:#666;">If you didn't request this, ignore this email — your PIN won't change.</p>`
  ).replace("<!--FOOTER-->", "");
  // Security message the person asked for: not gated (see the note at the top).
  return send(email, subject, html);
}
