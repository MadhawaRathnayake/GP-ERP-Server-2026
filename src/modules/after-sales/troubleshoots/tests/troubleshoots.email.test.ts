import { existsSync } from "node:fs"
import nodemailer from "nodemailer"
import { describe, expect, it } from "vitest"
import { bodyHtml, ccList, defaultBody, defaultSubject, replacementMessage } from "../troubleshoots.email.js"

describe("bodyHtml", () => {
  it("makes paragraphs, escaping HTML", () => {
    expect(bodyHtml("Dear <Sir>,\n\nThanks & regards")).toBe(
      '<p style="margin:0 0 12px 0;line-height:1.5;font-size:14px;">Dear &lt;Sir&gt;,</p>\n' +
        '<p style="margin:0 0 12px 0;line-height:1.5;font-size:14px;">Thanks &amp; regards</p>',
    )
  })

  it("turns numbered and bulleted paragraphs into lists", () => {
    expect(bodyHtml("1. Deliver\n2. Collect")).toMatch(/^<ol [^>]*><li [^>]*>Deliver<\/li><li [^>]*>Collect<\/li><\/ol>$/)
    expect(bodyHtml("• Pack it\n• Label it")).toMatch(/^<ul [^>]*><li [^>]*>Pack it<\/li><li [^>]*>Label it<\/li><\/ul>$/)
  })

  it("bolds the template's headings and a serial number", () => {
    expect(bodyHtml("Replacement & Exchange Process")).toContain("font-weight:bold;\">Replacement &amp; Exchange Process</p>")
    expect(bodyHtml("Serial# NO.: ABC-123 failed")).toContain("Serial# NO.: <strong>ABC-123</strong> failed")
  })
})

describe("ccList", () => {
  it("keeps each address once, ignoring case and blanks", () => {
    expect(ccList(["Accounts@GP.lk", "tech@gp.lk"], ["accounts@gp.lk", null, " sales@gp.lk "])).toEqual(["accounts@gp.lk", "tech@gp.lk", "sales@gp.lk"])
  })
})

describe("the template", () => {
  it("has a body for GP and for non-GP units", () => {
    expect(defaultBody(false)).toMatch(/^Dear Sir \/ Madam,/)
    expect(defaultBody(true)).toMatch(/^Dear Sir \/ Madam,/)
    expect(defaultBody(true)).not.toBe(defaultBody(false))
  })

  it("names the serial in the subject", () => {
    expect(defaultSubject("SN1")).toBe("Approval Received from Manufacturer to Replace Inverter, Serial# NO.: SN1")
  })

  it.each([false, true])("attaches files that exist (non-GP: %s)", (isNonGp) => {
    const message = replacementMessage({ isNonGp, to: "a@b.lk", cc: [], subject: "S", body: "Hello" })
    expect(message.attachments[0]!.filename).toBe("Customer acceptance letter.docx")
    expect(message.attachments[0]!.path).toContain(isNonGp ? "non-GP" : "letter.docx")
    for (const attachment of message.attachments) expect(existsSync(attachment.path)).toBe(true)
    expect(message.text).toMatch(/^Hello\n\n-- Gunda Power/)
    expect(message.html).toContain('src="cid:gp-logo"')
  })
})

describe("replacementMessage", () => {
  it("builds a whole email nodemailer can send", async () => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true })
    const message = replacementMessage({ isNonGp: false, to: "customer@example.com", cc: ["accounts@example.com"], subject: "Approval", body: "Hello" })
    const sent = await transport.sendMail(message)
    const raw = (sent.message as Buffer).toString()
    expect(sent.envelope).toEqual({ from: "aftersales@gundapower.com", to: ["customer@example.com", "accounts@example.com"] })
    expect(raw).toContain('filename="Customer acceptance letter.docx"')
    expect(raw).toContain("Content-ID: <gp-logo>")
  })
})
