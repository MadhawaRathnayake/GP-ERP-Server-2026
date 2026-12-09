import { readFileSync } from "node:fs"
import { join } from "node:path"
import nodemailer, { type Transporter } from "nodemailer"
import { env } from "#config/env.js"
import { EmailNotSentError, EmailNotSetUpError } from "./troubleshoots.errors.js"

// The warranty replacement email (docs/plans/after-sales.md D23), as the old system sent it (utils/replacementEmail.js):
// the template for a GP or non-GP unit, the After Sales signature with its images, and the customer acceptance letter.
// The files are in assets/after-sales/, read from where the server runs, so the wording can change without code.

const ASSETS = join(process.cwd(), "assets", "after-sales")

const COMPANY = {
  name: "Gunda Power (Private) Limited",
  fromName: "After Sales",
  department: "After Sales and Technical Department",
  address: "184, Buthgamuwa Road, Rajagiriya",
  mobile: "+94 70 188 5588",
  office: "+94 112 805 005",
  email: "aftersales@gundapower.com",
  web: "www.gundapower.com",
  webUrl: "https://www.gundapower.com",
  facebookUrl: "https://tinyurl.com/2p996yyu",
  instagramUrl: "https://tinyurl.com/Gunda-Power",
  youtubeUrl: "https://tinyurl.com/Gunda-YT",
}

const LETTER_NAME = "Customer acceptance letter.docx"
const letterFile = (isNonGp: boolean) => (isNonGp ? "Customer acceptance letter non-GP.docx" : LETTER_NAME)
const bodyFile = (isNonGp: boolean) => join("email-bodies", isNonGp ? "non-gp.txt" : "gp.txt")
const SIGNATURE_IMAGES = [
  { file: "logo.png", cid: "gp-logo" },
  { file: "facebook.png", cid: "gp-facebook" },
  { file: "instagram.png", cid: "gp-instagram" },
  { file: "youtube.png", cid: "gp-youtube" },
]

/** Paragraphs the template shows as headings. */
const HEADINGS = new Set(["Replacement & Exchange Process", "Customer Responsibility – Faulty Inverter Preparation"])

export const fromAddress = () => `${COMPANY.fromName} <${env.AFTER_SALES_EMAIL_FROM}>`
export const attachmentName = LETTER_NAME
export const emailConfigured = () => Boolean(env.SMTP_HOST)

export const defaultSubject = (serialNumber: string | null) =>
  `Approval Received from Manufacturer to Replace Inverter, Serial# NO.: ${serialNumber ?? ""}`.trim()

/** The template's text for a GP or non-GP unit. */
export const defaultBody = (isNonGp: boolean) => readFileSync(join(ASSETS, bodyFile(isNonGp)), "utf8").replace(/\r\n/g, "\n").trim()

/** The CC list: the setting's addresses, then the extra ones (e.g. the sales manager), each once, ignoring case. */
export function ccList(fromSettings: readonly string[], extra: readonly (string | null)[]) {
  const all = [...fromSettings, ...extra].filter((address) => address !== null).map((address) => address.trim().toLowerCase())
  return [...new Set(all.filter(Boolean))]
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const NUMBERED = /^\d+\.\s/
const BULLET = /^[•*-]\s/
const PARAGRAPH = "margin:0 0 12px 0;line-height:1.5;font-size:14px;"

/**
 * The body as HTML, as the old email looked: blank lines separate paragraphs; a paragraph of "1. " lines is a numbered
 * list, of "• " lines a bulleted one; the template's headings are bold; a serial number is bold.
 */
export function bodyHtml(body: string) {
  return body
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      if (HEADINGS.has(paragraph)) return `<p style="margin:16px 0 8px 0;line-height:1.5;font-size:14px;font-weight:bold;">${escapeHtml(paragraph)}</p>`
      const lines = paragraph.split("\n").map((line) => line.trim()).filter(Boolean)
      for (const [pattern, tag] of [[NUMBERED, "ol"], [BULLET, "ul"]] as const) {
        if (lines.every((line) => pattern.test(line))) {
          const items = lines.map((line) => `<li style="margin:0 0 6px 0;">${escapeHtml(line.replace(pattern, ""))}</li>`).join("")
          return `<${tag} style="margin:0 0 12px 0;padding-left:24px;line-height:1.5;font-size:14px;">${items}</${tag}>`
        }
      }
      const html = escapeHtml(paragraph)
        .replace(/\n/g, "<br/>")
        .replace(/(Serial#(?:\s*NO\.:?)?\s*)([A-Za-z0-9._-]+)/gi, "$1<strong>$2</strong>")
      return `<p style="${PARAGRAPH}">${html}</p>`
    })
    .join("\n")
}

const LINK = "color:#0E41C4;text-decoration:underline;font-weight:normal;"
const LABEL = "color:#0E41C4;font-weight:bold;text-decoration:none;"
const CONTACT = "font-size:10px;line-height:15px;font-family:Arial,Helvetica,sans-serif;color:#0E41C4;"
const TITLE = "font-size:15px;line-height:20px;font-weight:bold;color:#1A1A1A;"
const ICON = "border:0;display:inline-block;vertical-align:middle;"

// Email clients ignore stylesheets, so the signature is a table with inline styles; its images are attachments (cid:).
const signatureHtml = `
  <table cellpadding="0" cellspacing="0" border="0" width="520" style="margin-top:24px;border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;">
    <tr><td style="padding:0;font-size:12px;line-height:16px;color:#888888;">--</td></tr>
    <tr><td style="padding:4px 0 0 0;${TITLE}">${COMPANY.name} -</td></tr>
    <tr><td style="padding:0 0 8px 0;${TITLE}">${COMPANY.department}</td></tr>
    <tr><td style="border-top:1px solid #6D6D6D;font-size:0;line-height:0;height:1px;padding:0;">&nbsp;</td></tr>
    <tr>
      <td style="padding-top:14px;">
        <table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
          <tr>
            <td style="vertical-align:middle;padding:0;"><img src="cid:gp-logo" width="108" height="90" alt="Gunda Power" style="display:block;border:0;outline:none;" /></td>
            <td style="width:64px;min-width:64px;font-size:0;line-height:0;">&nbsp;</td>
            <td style="vertical-align:middle;${CONTACT}">
              <span style="${LABEL}">M:</span> <a href="tel:+94701885588" style="${LINK}">${COMPANY.mobile}</a><br/>
              <span style="${LABEL}">T:</span> <a href="tel:+94112805005" style="${LINK}">${COMPANY.office}</a><br/>
              <span style="${LABEL}">E:</span> <a href="mailto:${COMPANY.email}" style="${LINK}">${COMPANY.email}</a><br/>
              <span style="${LABEL}">A:</span> <span style="${LINK}">${COMPANY.address}</span><br/>
              <span style="${LABEL}">W:</span> <a href="${COMPANY.webUrl}" style="${LINK}">${COMPANY.web}</a>
              <div style="margin-top:8px;line-height:0;">
                <a href="${COMPANY.facebookUrl}" style="text-decoration:none;margin-right:6px;"><img src="cid:gp-facebook" width="20" height="20" alt="Facebook" style="${ICON}" /></a>
                <a href="${COMPANY.instagramUrl}" style="text-decoration:none;margin-right:6px;"><img src="cid:gp-instagram" width="20" height="20" alt="Instagram" style="${ICON}" /></a>
                <a href="${COMPANY.youtubeUrl}" style="text-decoration:none;"><img src="cid:gp-youtube" width="20" height="20" alt="YouTube" style="${ICON}" /></a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`

const signatureText = [
  `-- ${COMPANY.name} -`,
  COMPANY.department,
  "",
  `M: ${COMPANY.mobile}`,
  `T: ${COMPANY.office}`,
  `E: ${COMPANY.email}`,
  `A: ${COMPANY.address}`,
  `W: ${COMPANY.web}`,
].join("\n")

export interface ReplacementEmail {
  isNonGp: boolean
  to: string
  cc: string[]
  subject: string
  body: string
}

/** The message nodemailer sends: text and HTML with the signature, the acceptance letter and the signature images. */
export function replacementMessage({ isNonGp, to, cc, subject, body }: ReplacementEmail) {
  return {
    from: { name: COMPANY.fromName, address: env.AFTER_SALES_EMAIL_FROM },
    to,
    cc,
    subject,
    text: `${body}\n\n${signatureText}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;">\n${bodyHtml(body)}\n${signatureHtml}\n</div>`,
    attachments: [
      { filename: LETTER_NAME, path: join(ASSETS, letterFile(isNonGp)) },
      ...SIGNATURE_IMAGES.map(({ file, cid }) => ({ filename: file, path: join(ASSETS, "email-signature", file), cid, contentDisposition: "inline" as const })),
    ],
  }
}

let transporter: Transporter | undefined

/**
 * Sends the replacement email over SMTP (.env). 503 EMAIL_NOT_SET_UP without SMTP settings; 502 EMAIL_NOT_SENT when the
 * mail server refuses it or doesn't answer in time.
 */
export async function sendReplacementEmail(email: ReplacementEmail) {
  if (!env.SMTP_HOST) throw new EmailNotSetUpError()
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER && { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }),
    // Sent inside the transaction that saves it (D23), so it mustn't hang for long.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
  try {
    await transporter.sendMail(replacementMessage(email))
  } catch (error) {
    throw new EmailNotSentError(error instanceof Error ? error.message : "the mail server didn't accept it")
  }
}
