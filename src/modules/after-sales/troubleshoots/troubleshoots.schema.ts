import { z } from "zod"
import { money, dateOnly } from "#http/fields.js"
import { pageQuery, pageResult, documentListLimit, onlySearchesAbove100, searchText } from "#http/pagination.js"
import { referenceLink } from "#modules/sales/quotations/quotations.schema.js"
import { serialNumberText } from "#modules/warehouse/serial-items/serial-items.schema.js"
import { customerProblems, type CustomerFields } from "./troubleshoots.rules.js"

const customerId = z.string().regex(/^CUST\d{6,}$/, "Must be a customer id like CUST000001")
const productId = z.string().regex(/^PROD\d{6,}$/, "Must be a product id like PROD000001")
// Integer ids: anything above 2^31 − 1 can't exist (and would fail in Prisma, not 404).
const intId = z.coerce.number().int().positive().max(2147483647)
const text = (max: number) => z.string().trim().min(1).max(max)
const email = z.string().trim().toLowerCase().pipe(z.email())

/** A moment with its offset, e.g. 2026-12-08T09:30:00+05:30. */
const dateTime = z
  .codec(z.iso.datetime({ offset: true }), z.date(), {
    decode: (moment) => new Date(moment),
    encode: (date) => date.toISOString(),
  })
  .meta({ type: "string", format: "date-time", example: "2026-12-08T09:30:00+05:30" })

export const troubleshootIdParams = z.object({ id: intId })

export const troubleshootStatus = z
  .enum(["inProgress", "replacementConfirmed", "emailSent", "invoiced", "issued", "cancelled"])
  .describe(
    "inProgress → replacementConfirmed (Confirm Replacement, the manufacturer approved) → emailSent (the customer was " +
      "emailed the acceptance letter) → invoiced (its warranty invoice finalized) → issued (that invoice's delivery note " +
      "issued: the replacement left); cancelled, with a reason, before it is invoiced",
  )

const person = z.object({ id: z.string(), name: z.string() })

/** One step of a troubleshoot's history (oldest first). */
export const troubleshootEvent = z.object({
  id: z.number().int(),
  action: z.enum([
    "created",
    "replacementConfirmed",
    "emailSent",
    "feeSet",
    "cancelled",
    "invoiceCreated",
    "paymentConfirmed",
    "creditConfirmed",
    "confirmationUndone",
    "invoiced",
    "issued",
    "invoiceCancelled",
  ]),
  fromStatus: troubleshootStatus.nullable().describe("The status before; null when it was saved"),
  toStatus: troubleshootStatus,
  detail: z
    .string()
    .nullable()
    .describe("cancelled, invoiceCancelled: the reason; emailSent: who it went to; feeSet: the new fee; the invoice's steps: its number"),
  creator: person.nullable(),
  createdAt: z.date(),
})

const batteryCell = z.object({ cell: text(20), voltage: text(20) })
/** The battery cells measured (a JSON column, read back through this). */
export const batteryCellVoltages = z.array(batteryCell).max(32)

// A list row.
export const troubleshootSummary = z.object({
  id: z.number().int(),
  troubleshootNumber: z.string().describe("TS26DEC01000001"),
  isNonGp: z.boolean().describe("Bought elsewhere: the customer is typed, not picked"),
  customerId: z.string().nullable(),
  customer: z.object({ id: z.string(), code: z.string(), name: z.string() }).nullable(),
  customerName: z.string().nullable().describe("Non-GP: typed"),
  customerPhone: z.string().nullable(),
  customerEmail: z.string().nullable(),
  oldInvoiceId: z.number().int().nullable().describe("GP: the invoice the unit was sold on"),
  oldInvoiceNumber: z.string().nullable(),
  serialItemId: z.number().int().nullable().describe("The faulty unit, when the system knows it"),
  serialNumber: z.string().nullable(),
  productId: z.string().nullable(),
  model: z.string(),
  reportedAt: z.date(),
  installerName: z.string(),
  city: z.string(),
  manufacturerReference: z.string().nullable(),
  fee: money.nullable().describe("What the customer pays for the claim, without VAT; null: no fee"),
  status: troubleshootStatus,
  confirmedBy: z.string().nullable(),
  confirmedAt: z.date().nullable(),
  emailSentBy: z.string().nullable(),
  emailSentAt: z.date().nullable().describe("When the last replacement email was sent"),
  emailTo: z.string().nullable(),
  cancelReason: z.string().nullable(),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.date().nullable(),
  branchId: z.number().int().describe("The branch of the user who made it; GET /branches has its name"),
  createdBy: z.string().nullable(),
  creator: person.nullable(),
  createdAt: z.date(),
  modifiedBy: z.string().nullable(),
  modifiedAt: z.date().nullable(),
  isDeleted: z.boolean(),
})

export const troubleshoot = troubleshootSummary.extend({
  customer: z
    .object({ id: z.string(), code: z.string(), name: z.string(), phones: z.array(z.string()), email: z.string().nullable() })
    .nullable()
    .describe("GP unit: the customer, with what the printed report shows"),
  product: z.object({ sku: z.string(), title: z.string() }).nullable(),
  installationDate: dateOnly,
  distributorName: z.string(),
  country: z.string(),
  gridStandard: z.string().nullable(),
  softwareVersion: z.string().nullable(),
  dcInsulationOk: z.boolean().nullable(),
  errorDisplay: z.string().nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  ledPower: z.boolean(),
  ledOperation: z.boolean(),
  ledAlarm: z.boolean(),
  displayOn: z.boolean().nullable(),
  acVoltageL1: z.string().nullable(),
  acVoltageL2: z.string().nullable(),
  acVoltageL3: z.string().nullable(),
  acVoltageNPe: z.string().nullable(),
  gridPhase: z.enum(["single", "three"]).nullable(),
  gridSystem: z.enum(["TT", "TN", "IT"]).nullable(),
  pvVoltageDc1: z.string().nullable(),
  pvVoltageDc2: z.string().nullable(),
  pvVoltageDc3: z.string().nullable(),
  pvVoltageDc4: z.string().nullable(),
  batteryVoltage: z.string().nullable(),
  batteryCellVoltages,
  technicianName: z.string().nullable(),
  technicianPhone: z.string().nullable(),
  technicianEmail: z.string().nullable(),
  installerComments: z.array(z.string()),
  endUserName: z.string().nullable(),
  endUserPhone: z.string().nullable(),
  endUserEmail: z.string().nullable(),
  emailCc: z.array(z.string()),
  emailSubject: z.string().nullable(),
  emailBody: z.string().nullable(),
  confirmer: person.nullable(),
  emailSender: person.nullable(),
  canceller: person.nullable(),
  faultyUnitReceived: z.boolean().describe("The faulty unit was taken back (set with the warranty invoice)"),
  letterReceived: z.boolean().describe("The customer's signed acceptance letter was received"),
  invoices: z
    .array(
      z.object({
        id: z.number().int(),
        draftNumber: z.string(),
        invoiceNumber: z.string().nullable(),
        status: z.enum(["draft", "prepared", "paymentConfirmed", "creditConfirmed", "finalized", "cancelled", "cancelledAfterPrepared", "cancelledAfterFinalized"]),
        grandTotal: money,
      }),
    )
    .describe("Its warranty invoices, newest first; one at most isn't cancelled (GET /warranty-invoices/:id)"),
  faultyWarrantyEndsAt: dateOnly
    .nullable()
    .describe("When the faulty unit's warranty ends (its sale's line, or a previous replacement's): the warranty invoice's rest choice; null when unknown"),
  oldInvoiceFinalizedAt: z.date().nullable().describe("When the faulty unit was sold (its invoice's date)"),
  events: z.array(troubleshootEvent).describe("The history, oldest first"),
})

export const troubleshootPage = pageResult(troubleshootSummary)

export const troubleshootSummaryList = z.array(troubleshootSummary)

export const troubleshootIdsQuery = z.object({
  ids: z
    .string()
    .regex(/^[1-9]\d*(,[1-9]\d*)*$/, "Comma-separated troubleshoot ids")
    .transform((list) => [...new Set(list.split(",").map(Number))])
    .pipe(z.array(z.number().int().max(2147483647)).max(100))
    .describe("Comma-separated troubleshoot ids, at most 100"),
})

export const listTroubleshootsQuery = pageQuery
  .extend({
    limit: documentListLimit,
    q: searchText
      .optional()
      .describe("Every word (3+ characters) must match part of the number, the customer's code or name, the installer, the serial, the model or the manufacturer's reference"),
    since: dateOnly
      .optional()
      .describe("Created on or after this day (UTC), plus every older one still open: a list's usual window"),
    status: troubleshootStatus.optional(),
  })
  .refine(...onlySearchesAbove100)

// The fault report. Status, fee, the email and the audit columns aren't here: they change through their own routes.
const troubleshootFields = z.object({
  isNonGp: z.boolean().describe("Bought elsewhere: type the customer instead of picking one"),
  customerId: customerId.nullable().describe("GP unit: who bought it"),
  customerName: text(200).nullable().describe("Non-GP unit: required"),
  customerPhone: text(50).nullable().describe("Non-GP unit: required"),
  customerEmail: email.nullable().describe("Non-GP unit: where the replacement email goes"),
  oldInvoiceId: referenceLink("GP unit: id of the finalized invoice it was sold on, to this customer"),
  serialNumber: serialNumberText
    .nullable()
    .describe("The faulty unit's serial; required for a GP unit. A unit the system knows is linked and sets the product"),
  productId: productId.nullable().describe("The GP model; its title is copied into model. Ignored when the serial is a known unit"),
  model: text(200).nullable().describe("Typed when the unit isn't a GP model"),
  reportedAt: dateTime.describe("When the fault was reported; not in the future"),
  installationDate: dateOnly.describe("When the unit was installed"),
  installerName: text(200).describe("The installer company"),
  distributorName: text(200),
  country: text(100),
  city: text(100),
  gridStandard: text(100).nullable(),
  softwareVersion: text(100).nullable(),
  dcInsulationOk: z.boolean().nullable().describe("DC insulation (ISO) check passed; null: not checked"),
  errorDisplay: text(500).nullable(),
  errorCode: text(100).nullable(),
  errorMessage: text(1000).nullable(),
  ledPower: z.boolean(),
  ledOperation: z.boolean(),
  ledAlarm: z.boolean(),
  displayOn: z.boolean().nullable(),
  acVoltageL1: text(50).nullable(),
  acVoltageL2: text(50).nullable(),
  acVoltageL3: text(50).nullable(),
  acVoltageNPe: text(50).nullable(),
  gridPhase: z.enum(["single", "three"]).nullable(),
  gridSystem: z.enum(["TT", "TN", "IT"]).nullable().describe("TT (5 wire), TN (4 wire), IT (3 wire)"),
  pvVoltageDc1: text(50).nullable(),
  pvVoltageDc2: text(50).nullable(),
  pvVoltageDc3: text(50).nullable(),
  pvVoltageDc4: text(50).nullable(),
  batteryVoltage: text(50).nullable(),
  batteryCellVoltages,
  technicianName: text(200).nullable().describe("Who checked it on site"),
  technicianPhone: text(50).nullable(),
  technicianEmail: email.nullable(),
  installerComments: z.array(text(1000)).max(5),
  endUserName: text(200).nullable().describe("Whose site it is installed at"),
  endUserPhone: text(50).nullable(),
  endUserEmail: email.nullable(),
})

/** Adds the customer rules' problems (troubleshoots.rules.ts) as issues on their fields. */
function checkCustomer(fields: CustomerFields, ctx: z.RefinementCtx) {
  for (const [path, message] of Object.entries(customerProblems(fields))) ctx.addIssue({ code: "custom", message, path: [path] })
}

export const createTroubleshootBody = troubleshootFields
  .extend({
    isNonGp: troubleshootFields.shape.isNonGp.default(false),
    customerId: troubleshootFields.shape.customerId.default(null),
    customerName: troubleshootFields.shape.customerName.default(null),
    customerPhone: troubleshootFields.shape.customerPhone.default(null),
    customerEmail: troubleshootFields.shape.customerEmail.default(null),
    oldInvoiceId: troubleshootFields.shape.oldInvoiceId.default(null),
    serialNumber: troubleshootFields.shape.serialNumber.default(null),
    productId: troubleshootFields.shape.productId.default(null),
    model: troubleshootFields.shape.model.default(null),
    gridStandard: troubleshootFields.shape.gridStandard.default(null),
    softwareVersion: troubleshootFields.shape.softwareVersion.default(null),
    dcInsulationOk: troubleshootFields.shape.dcInsulationOk.default(null),
    errorDisplay: troubleshootFields.shape.errorDisplay.default(null),
    errorCode: troubleshootFields.shape.errorCode.default(null),
    errorMessage: troubleshootFields.shape.errorMessage.default(null),
    displayOn: troubleshootFields.shape.displayOn.default(null),
    acVoltageL1: troubleshootFields.shape.acVoltageL1.default(null),
    acVoltageL2: troubleshootFields.shape.acVoltageL2.default(null),
    acVoltageL3: troubleshootFields.shape.acVoltageL3.default(null),
    acVoltageNPe: troubleshootFields.shape.acVoltageNPe.default(null),
    gridPhase: troubleshootFields.shape.gridPhase.default(null),
    gridSystem: troubleshootFields.shape.gridSystem.default(null),
    pvVoltageDc1: troubleshootFields.shape.pvVoltageDc1.default(null),
    pvVoltageDc2: troubleshootFields.shape.pvVoltageDc2.default(null),
    pvVoltageDc3: troubleshootFields.shape.pvVoltageDc3.default(null),
    pvVoltageDc4: troubleshootFields.shape.pvVoltageDc4.default(null),
    batteryVoltage: troubleshootFields.shape.batteryVoltage.default(null),
    technicianName: troubleshootFields.shape.technicianName.default(null),
    technicianPhone: troubleshootFields.shape.technicianPhone.default(null),
    technicianEmail: troubleshootFields.shape.technicianEmail.default(null),
    endUserName: troubleshootFields.shape.endUserName.default(null),
    endUserPhone: troubleshootFields.shape.endUserPhone.default(null),
    endUserEmail: troubleshootFields.shape.endUserEmail.default(null),
    reportedAt: troubleshootFields.shape.reportedAt.optional().describe("When the fault was reported; now when left out"),
    distributorName: troubleshootFields.shape.distributorName.default("Gunda Power (Private) Limited"),
    ledPower: troubleshootFields.shape.ledPower.default(false),
    ledOperation: troubleshootFields.shape.ledOperation.default(false),
    ledAlarm: troubleshootFields.shape.ledAlarm.default(false),
    batteryCellVoltages: troubleshootFields.shape.batteryCellVoltages.default([]),
    installerComments: troubleshootFields.shape.installerComments.default([]),
  })
  .superRefine(checkCustomer)
  .refine((body) => body.productId !== null || body.model !== null || body.serialNumber !== null, {
    message: "Pick the product or type the model",
    path: ["model"],
  })

// From the fields without defaults (see the pitfall in AGENTS.md); the customer rules are checked by the service against
// the saved troubleshoot.
export const updateTroubleshootBody = troubleshootFields.partial()

export const confirmReplacementBody = z.object({
  manufacturerReference: text(100).nullable().default(null).describe("The manufacturer's claim or RMA number, when given"),
})

export const setFeeBody = z.object({
  fee: money
    .refine((fee) => fee.gt(0) && fee.decimalPlaces() <= 2, "A fee is more than 0, with at most 2 decimals")
    .nullable()
    .describe("Without VAT; null removes the fee"),
})

export const cancelTroubleshootBody = z.object({ reason: text(500).describe("Why it is cancelled") })

export const sendEmailBody = z.object({
  to: email.describe("The customer's address"),
  cc: z
    .array(email)
    .max(30)
    .refine((emails) => new Set(emails).size === emails.length, "Each address once")
    .describe("As the draft gave them, changed if needed"),
  subject: text(300),
  body: text(20_000).describe("Plain text; blank lines separate paragraphs. The signature is added by the server"),
})

/** The email as it would be sent now, for the Send Email page to show and change. */
export const emailDraft = z.object({
  from: z.string().describe("Who it comes from"),
  to: z.string().nullable().describe("The customer's address; null when the system doesn't have one (type it)"),
  cc: z.array(z.string()).describe("Admin → Settings' after-sales CC list, and a GP unit's sales manager"),
  subject: z.string(),
  body: z.string().describe("The last one sent, else the template for a GP or non-GP unit"),
  attachmentName: z.string().describe("The acceptance letter attached"),
  configured: z.boolean().describe("false: the server can't send email yet (no SMTP settings); sending answers 503"),
})

export type ListTroubleshootsQuery = z.infer<typeof listTroubleshootsQuery>
export type CreateTroubleshootBody = z.infer<typeof createTroubleshootBody>
export type UpdateTroubleshootBody = z.infer<typeof updateTroubleshootBody>
export type SendEmailBody = z.infer<typeof sendEmailBody>
