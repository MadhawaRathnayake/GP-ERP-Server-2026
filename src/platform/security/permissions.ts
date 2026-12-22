import { z } from "zod"

// Every permission in the app, grouped by screen. This is the source of truth: the Permission table is filled from it
// at boot (permissions-sync.plugin.ts), and roles are granted rows of that table. A user has the permissions of their role.
//
//   Backend:   config: { permission: "PRODUCTS.CREATE" }        on a route → 403 without it
//   Frontend:  GET /api/v1/auth/me → permissions: ["PRODUCTS.VIEW", …]; show a screen when the user has <SCREEN>.VIEW
//
// To add one: add a line here, put it on a route, grant it to a role. A typo in a route is a compile error.
export const PERMISSIONS = {
  // The admin screen shows the cards of the groups below that the user can view. Users and roles: an admin manages only
  // the roles under their own role and the users in them (modules/admin/roles/roles.service.access.ts).
  USERS: {
    VIEW: "See users (admin screen)",
    CREATE: "Create users in the roles under your own role",
    EDIT: "Edit and deactivate users in the roles under your own role",
  },
  ROLES: {
    VIEW: "See roles and their permissions (admin screen)",
    CREATE: "Create roles under your own role",
    EDIT: "Edit the roles under your own role, giving them only permissions your own role has",
  },
  SETTINGS: {
    VIEW: "See company settings (admin screen)",
    EDIT: "Change company settings (currency, country, timezone, VAT)",
  },
  DROPDOWNS: {
    VIEW: "See which users each dropdown offers (admin screen)",
    EDIT: "Choose which users each dropdown offers, e.g. sales managers",
  },
  APPROVALS: {
    VIEW: "See which screens need approval (admin screen)",
    EDIT: "Turn approval on or off per screen",
  },
  BRANCHES: {
    VIEW: "See branches (admin screen)",
    CREATE: "Create branches",
    EDIT: "Rename and restore branches",
    DELETE: "Delete branches nobody belongs to",
  },
  WAREHOUSES: {
    VIEW: "See warehouses (admin screen)",
    CREATE: "Create warehouses",
    EDIT: "Rename and restore warehouses",
    DELETE: "Delete warehouses",
  },
  DASHBOARD: { VIEW: "Open the dashboard" },
  PRODUCTS: {
    VIEW: "View products",
    CREATE: "Create products",
    EDIT: "Edit products",
    DELETE: "Delete products",
    ADJUST_STOCK: "Add or remove stock by hand, with a reason (serial-tracked products: by serial number); asks for approval when stock adjustments need it",
  },
  STOCK_ADJUSTMENTS: {
    VIEW: "See stock adjustments by hand: the ones waiting for approval and the recent ones",
    APPROVE: "Approve pending stock adjustments (the stock changes then)",
    REJECT: "Reject pending stock adjustments, with a reason",
  },
  PRODUCT_SYNC: {
    VIEW: "See product changes from Contentful and their history",
    CHECK: "Check Contentful for product changes now",
    SYNC: "Sync product changes from Contentful into the ERP",
  },
  SERIAL_ITEMS: {
    VIEW: "View serial numbers: find a unit, its invoice, customer, warranty and history",
    EDIT: "Correct a unit's serial, pallet or accessory serials",
  },
  ACCESSORIES: {
    VIEW: "View the accessory list (what can come in a product's box with its own serial)",
    CREATE: "Create accessories",
    EDIT: "Edit accessories",
    DELETE: "Delete accessories",
  },
  CATEGORY: {
    VIEW: "View category",
    CREATE: "Create category",
    EDIT: "Edit category",
    DELETE: "Delete category",
  },
  CUSTOMERS: { 
    VIEW: "View customers",
    CREATE: "Create customers",
    EDIT: "Edit customers",
    DELETE: "Delete customers"
  },
  SUPPLIERS: {
    VIEW: "View suppliers",
    CREATE: "Create suppliers",
    EDIT: "Edit suppliers",
    DELETE: "Delete suppliers",
  },
  QUOTATIONS: {
    VIEW: "View quotations",
    CREATE: "Create quotations",
    EDIT: "Edit the details and lines of active quotations",
    DELETE: "Delete quotations",
    RESTORE: "Restore deleted quotations",
    CONFIRM_PAYMENT: "Confirm payment for quotations",
    CONFIRM_CREDIT: "Confirm credit for quotations",
    UNDO_CONFIRMATION: "Undo a payment or credit confirmation (also needed to reopen one cancelled after it)",
    CANCEL: "Cancel quotations",
    REOPEN: "Reopen cancelled quotations",
  },
  INVOICES: {
    VIEW: "View invoices",
    CREATE: "Create an invoice from a confirmed quotation",
    CREATE_DIRECT: "Create an invoice without a quotation",
    EDIT: "Edit draft and prepared invoices: prices, discounts, lines, payment and notes",
    ADD_SERIALS: "Scan the serial numbers of the units on draft and prepared invoices (the warehouse)",
    FINALIZE: "Finalize prepared invoices (gives the invoice number and commits the stock)",
    SET_PREPARER: "Add or change the item preparer, which makes the invoice prepared (needed to finalize)",
    CANCEL: "Cancel draft and prepared invoices with a reason, or ask to cancel a finalized one when that needs approval",
    CANCEL_FINALIZED: "Also cancel finalized invoices (their stock and sold units come back - need approval)",
    APPROVE_CANCEL: "Approve requests to cancel an invoice (a finalized one also needs Cancel finalized)",
    REJECT_CANCEL: "Reject requests to cancel an invoice, with a reason",
    CREATE_DELIVERY_NOTE: "Make a new delivery note for a finalized invoice whose delivery note was cancelled",
  },
  DELIVERY_NOTES: {
    VIEW: "View delivery notes",
    SET_VERIFIER: "Add or change the item verifier of draft delivery notes",
    SET_ISSUER: "Add the item issuer, which issues the delivery note",
    SET_DISPATCH: "Set or change the dispatch date and delivery method of issued delivery notes",
    CONFIRM_DELIVERED: "Confirm issued delivery notes delivered",
    CANCEL: "Cancel draft delivery notes with a reason (the stock stays committed to the invoice)",
  },
  SALES_OVERVIEW: {
    VIEW: "View the sales overview: every sales order from quotation to delivery, with its documents' numbers, totals and stage",
  },
  INTERNAL_REQUISITIONS: {
    VIEW: "View internal requisitions",
    CREATE: "Create internal requisitions",
    EDIT: "Edit pending and rejected internal requisitions (editing a rejected one resubmits it)",
    APPROVE: "Approve pending internal requisitions",
    REJECT: "Reject pending internal requisitions, with a reason",
    CANCEL: "Cancel internal requisitions, with a reason (once its purchase order or GRN, if any, is cancelled)",
  },
  PURCHASE_ORDERS: {
    VIEW: "View purchase orders",
    CREATE: "Create a purchase order from a local internal requisition (from a pending one also needs Approve internal requisitions)",
    EDIT: "Edit pending and rejected purchase orders (editing a rejected one resubmits it)",
    APPROVE: "Approve pending purchase orders",
    REJECT: "Reject pending purchase orders, with a reason",
    CANCEL: "Cancel purchase orders, with a reason (once its GRN, if any, is cancelled)",
  },
  GOODS_RECEIVED_NOTES: {
    VIEW: "View goods received notes (GRNs)",
    CREATE: "Create a draft GRN from an approved purchase order or international internal requisition",
    EDIT: "Enter and edit the deliveries of draft and partially completed GRNs (an edit of goods in stock moves the difference)",
    COMPLETE: "Mark GRNs partially completed or completed (puts the entered goods into stock)",
    CANCEL: "Cancel draft GRNs, with a reason",
    ADD_SERIALS: "Add the serial numbers of received serial-tracked goods",
  },
  STOCK_TRANSFERS: {
    VIEW: "View stock transfers",
    CREATE: "Create stock transfers (reserves their stock in the warehouse they leave from)",
    EDIT: "Edit pending and rejected stock transfers (editing a rejected one resubmits it)",
    DELETE: "Cancel stock transfers that nothing has been sent of, with a reason (gives back their stock)",
    APPROVE: "Approve pending stock transfers",
    REJECT: "Reject pending stock transfers, with a reason (gives back their stock)",
    SEND: "Send a shipment of a stock transfer (its goods leave the warehouse and are in transit)",
    RECEIVE: "Receive goods of a stock transfer in the warehouse it goes to",
  },
  REPAIR_RECEIVED_NOTES: {
    VIEW: "View repair received notes (items brought in for repair)",
    CREATE: "Create repair received notes",
    EDIT: "Edit repair received notes while the item is received (not yet confirmed for repair)",
    CONFIRM: "Confirm repair on received items (Confirm Repair)",
    CANCEL: "Cancel a repair job (its repair received note and its repair), with a reason; held parts go back to stock",
    CANCEL_COMPLETED: "Also cancel a repair job whose repair is completed (its spare parts, already out of stock, come back)",
    REOPEN: "Reopen a cancelled repair job, with a reason: it goes back to the step it was cancelled at",
  },
  REPAIRS: {
    VIEW: "View repairs",
    CREATE: "Create the repair of a repair received note confirmed for repair (holds its spare parts)",
    EDIT: "Edit repairs in progress: details, spare parts, service charge, scanning the parts' serial numbers",
    NO_CHARGE: "Save a non-GP repair's service charge as 0 (no charge)",
    COMPLETE: "Complete repairs (their spare parts leave stock)",
    REOPEN: "Reopen completed repairs, with a reason (their spare parts come back, held for the repair)",
  },
  REPAIR_INVOICES: {
    VIEW: "View repair invoices (the invoices of completed repairs)",
    CREATE: "Create the invoice of a completed repair (a draft: its spare parts and service charge)",
    EDIT: "Edit draft repair invoices: customer, payment, due date, notes",
    CHANGE_PRICES: "Change a repair invoice's part prices or service charge (from the product's price and the repair's charge)",
    CONFIRM_PAYMENT: "Confirm a draft repair invoice's payment",
    CONFIRM_CREDIT: "Confirm credit on a draft repair invoice whose payment method is Credit",
    UNDO_CONFIRMATION: "Undo a repair invoice's payment or credit confirmation (back to draft)",
    FINALIZE: "Finalize repair invoices once payment or credit is confirmed (the repair is issued)",
    CANCEL: "Cancel repair invoices, with a reason (a finalized one takes the repair back to completed)",
  },
  TROUBLESHOOTS: {
    VIEW: "View troubleshoots (warranty claims for faulty inverters)",
    CREATE: "Create troubleshoots (the fault report for the manufacturer)",
    EDIT: "Edit troubleshoots until the replacement email is sent or the warranty invoice is made",
    CONFIRM_REPLACEMENT: "Confirm Replacement on a troubleshoot once the manufacturer approves it",
    SEND_EMAIL: "Send the replacement email (with the customer acceptance letter) to the customer, once",
    RESEND_EMAIL: "Send a troubleshoot's replacement email again (e.g. it went to a wrong address)",
    SET_FEE: "Set or remove the fee the customer pays for a warranty claim",
    CANCEL: "Cancel troubleshoots, with a reason",
    DELETE: "Delete troubleshoots still in progress",
  },
  WARRANTY_INVOICES: {
    VIEW: "View warranty invoices (the invoices that issue warranty replacements)",
    CREATE: "Create the warranty invoice of a troubleshoot confirmed for replacement (a draft: the replacement units, their warranty, the fee)",
    EDIT: "Edit draft warranty invoices: customer, payment, replacement units and their warranty",
    CHANGE_FEE: "Change or remove a warranty invoice's fee (the troubleshoot's), or whether VAT is added to it",
    ADD_SERIALS: "Scan the replacement units' serial numbers on draft warranty invoices",
    CONFIRM_PAYMENT: "Confirm a draft warranty invoice's payment (only one with a fee)",
    CONFIRM_CREDIT: "Confirm credit on a draft warranty invoice whose payment method is Credit",
    UNDO_CONFIRMATION: "Undo a warranty invoice's payment or credit confirmation (back to draft)",
    FINALIZE: "Finalize warranty invoices (the replacement is committed and its delivery note made)",
    CANCEL: "Cancel warranty invoices, with a reason (a finalized one also needs Reverse issue)",
    REVERSE_ISSUE: "Reverse the issue of a replacement (cancel its finalized warranty invoice): the unit goes back into stock",
  },
  PURCHASE_OVERVIEW: {
    VIEW: "View the purchase overview: every internal requisition from approval to goods received, with its purchase order, GRN, totals and stage",
  },
  // Reports, Summaries and AI reports in the sidebar show with REPORTS.VIEW; each report under them needs its own VIEW.
  REPORTS: { VIEW: "See the Reports, Summaries and AI reports sections in the sidebar (each report needs its own permission)" },
  INVOICE_REPORT: { VIEW: "Open the invoice report and export it to PDF and Excel" },
  ITEM_REPORT: { VIEW: "Open the item report (invoice lines with cost) and export it to PDF and Excel" },
  QUOTATION_REPORT: { VIEW: "Open the quotation report and export it to PDF and Excel" },
  SALES_SUMMARY: { VIEW: "Open the sales summary and export it to PDF" },
} as const satisfies Record<string, Record<string, string>>

export type ScreenCode = keyof typeof PERMISSIONS

/** "SCREEN.PERMISSION", e.g. "PRODUCTS.CREATE" */
export type PermissionKey = {
  [S in ScreenCode]: `${S}.${Extract<keyof (typeof PERMISSIONS)[S], string>}`
}[ScreenCode]

export interface PermissionDefinition {
  key: PermissionKey
  screenCode: ScreenCode
  permissionCode: string
  description: string
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = Object.entries(PERMISSIONS).flatMap(([screenCode, codes]) =>
  Object.entries(codes).map(([permissionCode, description]) => ({
    key: `${screenCode}.${permissionCode}` as PermissionKey,
    screenCode: screenCode as ScreenCode,
    permissionCode,
    description,
  })),
)

const PERMISSION_KEYS = PERMISSION_DEFINITIONS.map((p) => p.key) as [PermissionKey, ...PermissionKey[]]

/**
 * Permission groups only the Super Admin can grant or take away, on any role. An admin can't give them to the roles
 * under them even when their own role has them.
 */
export const SUPER_ADMIN_ONLY_SCREENS: readonly ScreenCode[] = ["SETTINGS", "DROPDOWNS", "APPROVALS", "BRANCHES"]

export const isSuperAdminOnly = (key: PermissionKey) => SUPER_ADMIN_ONLY_SCREENS.some((screen) => key.startsWith(`${screen}.`))

export const toPermissionKey = ({ screenCode, permissionCode }: { screenCode: string; permissionCode: string }) =>
  `${screenCode}.${permissionCode}`

export const isPermissionKey = (key: string): key is PermissionKey => (PERMISSION_KEYS as string[]).includes(key)

export const permissionKeySchema = z.enum(PERMISSION_KEYS)

/** Permission keys in request bodies; duplicates are dropped. */
export const permissionKeysInput = z.array(permissionKeySchema).transform((keys) => [...new Set(keys)])
