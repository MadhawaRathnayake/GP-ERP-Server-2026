// Every screen whose documents can need approval, with the label Admin → Approvals shows. The key is the screen's
// permission group. To give a screen approval:
//   1. add a line here (no migration: the rule row is written the first time an admin saves it; until then approval is
//      required);
//   2. give the screen's status enum pending, approved and rejected, and its permission group APPROVE and REJECT;
//   3. on save, start the document with savedStatus(), and call approveOnSave() when that is approved; its approve and
//      reject routes call recordApproval() in the transaction that changes the status, and its detail response
//      includes listApprovals().
export const APPROVAL_SCREENS = {
  INTERNAL_REQUISITIONS: "Internal requisitions",
  PURCHASE_ORDERS: "Purchase orders",
  STOCK_TRANSFERS: "Stock transfers",
  // Not a document's approval but its cancellation's: an invoice stays as it is while a request waits, and approving it
  // cancels the invoice (modules/sales/invoices/invoices.service.ts). Its permissions are INVOICES.APPROVE_CANCEL and REJECT_CANCEL.
  INVOICE_CANCELLATIONS: "Invoice cancellations",
  // Stock changed by hand, with no document behind it: a pending StockAdjustment moves no stock until approved
  // (modules/master-data/products/products.service.adjustments.ts).
  STOCK_ADJUSTMENTS: "Stock adjustments",
} as const satisfies Record<string, string>

export type ApprovalScreen = keyof typeof APPROVAL_SCREENS

export const APPROVAL_SCREEN_CODES = Object.keys(APPROVAL_SCREENS) as [ApprovalScreen, ...ApprovalScreen[]]
