import type { Prisma } from "#generated/prisma/client.js"
import { getSettings, today } from "#modules/admin/settings/settings.service.js"

// Every new document number has one format, TT YY MON BB NNNNNN: IN26DEC01000001 (docs/plans/warehouses.md §4).
// One counter per type, branch and month; a draft counts on its own and ends in -draft (IN26DEC01000003-draft).
// Documents made before keep their old numbers (GPQ-0000001, 26NOV_GP01_14, …).

/** The two letters a document's number starts with. */
export type DocumentType =
  | "QT" // quotation
  | "SO" // sales order
  | "IN" // invoice
  | "DN" // delivery note
  | "IR" // internal requisition
  | "PO" // purchase order
  | "GR" // goods received note
  | "ST" // stock transfer
  | "RN" // repair received note
  | "RP" // repair
  | "TS" // troubleshoot

const DRAFT_SUFFIX = "-draft"

/**
 * The next number of a document type, for today in the company timezone and the document's branch (next_document_number(),
 * hand-written SQL, 20261204150000_document_numbers). Call it inside the transaction that saves the document: a rollback
 * gives the number back.
 */
export async function nextDocumentNumber(tx: Prisma.TransactionClient, type: DocumentType, branchId: number, { draft = false } = {}) {
  const { timezone } = await getSettings()
  const day = today(timezone).toISOString().slice(0, 10) // as text: a Date would be cast in the session's timezone
  const [row] = await tx.$queryRaw<{ number: string }[]>`
    SELECT next_document_number(${type}, ${day}::date, ${branchId}, ${draft}) AS number`
  if (!row?.number) throw new Error(`next_document_number() gave no number: branch ${branchId} doesn't exist`)
  return row.number
}

/** Whether a number is a draft's, which gets its final number when the document is finalized or issued. */
export const isDraftNumber = (number: string) => number.endsWith(DRAFT_SUFFIX)
