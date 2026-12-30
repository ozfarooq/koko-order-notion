// Email from the CRM: the temporary password for a new login, and the "Forgot password?" link.
// Sent through Resend's HTTP API (resend.com) with RESEND_API_KEY, from no-reply@kokoatelier.com (verified in Resend;
// MAIL_FROM overrides it). Links point at APP_URL, never at the request's own host
// (a forged Host header must not be able to send people a reset link to someone else's site).
import { HttpError } from './basics.js'

export const appUrl = () => (process.env.APP_URL || 'https://crm.kokoatelier.com').replace(/\/+$/, '')
const FROM = () => process.env.MAIL_FROM || 'Koko Atelier <no-reply@kokoatelier.com>'
export const mailConfigured = () => !!process.env.RESEND_API_KEY

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export async function sendMail({ to, subject, text, html }) {
  if (!mailConfigured()) throw new HttpError(503, 'Email is not set up yet (RESEND_API_KEY)')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM(), to: [to], subject, text, html }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new HttpError(502, `The email could not be sent (${body.message || res.status})`)
  }
  return { sent: true }
}

// One simple branded layout: wine button, plain text beside it for mail apps that block HTML
function layout(title, paragraphs, button) {
  const p = paragraphs.map((t) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#2B2530">${t}</p>`).join('')
  const b = button ? `<p style="margin:22px 0"><a href="${esc(button.href)}" style="display:inline-block;background:#7B2D45;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px">${esc(button.label)}</a></p>` : ''
  return `<!doctype html><html><body style="margin:0;background:#F7F4F5;padding:24px;font-family:Inter,Segoe UI,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #ECE6E9;border-radius:16px;padding:28px">
<p style="margin:0 0 18px;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#7B2D45;font-weight:600">Koko Atelier CRM</p>
<h1 style="margin:0 0 16px;font-size:22px;color:#1D1820">${esc(title)}</h1>${p}${b}
<p style="margin:22px 0 0;font-size:12px;color:#8F8894">Sent by the Koko Atelier CRM. If you weren't expecting this, you can ignore it.</p>
</div></body></html>`
}

export function inviteEmail({ name, username, tempPassword, hours }) {
  const link = `${appUrl()}/login`
  return {
    subject: 'Your Koko Atelier CRM login',
    text: `Hello ${name},\n\nA login has been made for you on the Koko Atelier CRM.\n\nSign in at ${link}\nUsername: ${username}\nTemporary password: ${tempPassword}\n\nThe temporary password works for ${hours} hours. When you sign in you'll choose your own password.\n`,
    html: layout('Your login is ready', [
      `Hello ${esc(name)},`,
      'A login has been made for you on the Koko Atelier CRM.',
      `Username: <b>${esc(username)}</b><br>Temporary password: <b style="font-family:Consolas,monospace;font-size:16px">${esc(tempPassword)}</b>`,
      `The temporary password works for ${hours} hours. When you sign in you'll choose your own password.`,
    ], { href: link, label: 'Sign in' }),
  }
}

export function resetEmail({ name, token, minutes }) {
  const link = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`
  return {
    subject: 'Reset your Koko Atelier CRM password',
    text: `Hello ${name},\n\nSomeone asked to reset the password for your Koko Atelier CRM login. To choose a new one, open:\n${link}\n\nThe link works once, for ${minutes} minutes. If you didn't ask for this, ignore this email: your password stays the same.\n`,
    html: layout('Reset your password', [
      `Hello ${esc(name)},`,
      'Someone asked to reset the password for your Koko Atelier CRM login.',
      `The link works once, for ${minutes} minutes. If you didn't ask for this, ignore this email: your password stays the same.`,
    ], { href: link, label: 'Choose a new password' }),
  }
}
