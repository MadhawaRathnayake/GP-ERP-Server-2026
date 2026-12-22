import { PERMISSION_DEFINITIONS, isSuperAdminOnly, type PermissionKey } from "#security/permissions.js"

// The owner's decisions: who each old account and name becomes, the roles, and what the roles may do. The only place where
// people are decided by hand: everything else in the users record is read from the backup.

export const EMAIL_DOMAIN = "@gundapower.com"

export type RoleName =
  | "System Admin" | "Management"
  | "Finance Admin" | "Finance Team"
  | "Sales Admin" | "Sales Team"
  | "Procurement Admin" | "Procurement Team"
  | "Warehouse Admin" | "Warehouse Team"
  | "Technical Admin" | "Technical Team"

export interface Role {
  group: string // the heading its people are listed under
  description: string // shown in the role editor too
  isTeamAdmin?: true // exactly one person has it
  managedBy: RoleName | "Super Admin"
  permissions: PermissionKey[]
}

// ─── What each role may do ──────────────────────────────────────────────────
// "Managed by" is only the order of the roles: a role may do no more than the one above it. Adding and changing people
// needs USERS and ROLES permissions, which only the System Admin has.

const EVERYONE: PermissionKey[] = [
  "DASHBOARD.VIEW", "PRODUCTS.VIEW", "CATEGORY.VIEW", "ACCESSORIES.VIEW", "CUSTOMERS.VIEW", "SUPPLIERS.VIEW",
]

// Editing a product covers its price: only the five team admins should change it, or create a stock transfer.
const EVERY_ADMIN: PermissionKey[] = [
  "PRODUCTS.EDIT",
  "STOCK_TRANSFERS.VIEW", "STOCK_TRANSFERS.CREATE", "STOCK_TRANSFERS.EDIT", "STOCK_TRANSFERS.DELETE",
]

const FINANCE_TEAM: PermissionKey[] = [
  ...EVERYONE,
  "QUOTATIONS.VIEW", "QUOTATIONS.CONFIRM_PAYMENT",
  "INVOICES.VIEW", "INVOICES.CREATE", "INVOICES.EDIT", "INVOICES.CANCEL",
  "DELIVERY_NOTES.VIEW", "SALES_OVERVIEW.VIEW",
  "REPAIR_INVOICES.VIEW", "REPAIR_INVOICES.CONFIRM_PAYMENT", "REPAIR_INVOICES.CONFIRM_CREDIT", "REPAIR_INVOICES.FINALIZE",
  "WARRANTY_INVOICES.VIEW", "WARRANTY_INVOICES.CONFIRM_PAYMENT", "WARRANTY_INVOICES.CONFIRM_CREDIT",
  "REPORTS.VIEW", "INVOICE_REPORT.VIEW", "QUOTATION_REPORT.VIEW",
]
const FINANCE_ADMIN: PermissionKey[] = [
  ...FINANCE_TEAM, ...EVERY_ADMIN,
  // Reopening a quotation that was cancelled after its confirmation needs both.
  "QUOTATIONS.UNDO_CONFIRMATION", "QUOTATIONS.REOPEN",
  "REPAIR_INVOICES.UNDO_CONFIRMATION", "WARRANTY_INVOICES.UNDO_CONFIRMATION",
  "REPAIR_INVOICES.CANCEL", "ITEM_REPORT.VIEW", "SALES_SUMMARY.VIEW",
]

const SALES_TEAM: PermissionKey[] = [
  ...EVERYONE,
  "CUSTOMERS.CREATE", "CUSTOMERS.EDIT",
  "QUOTATIONS.VIEW", "QUOTATIONS.CREATE", "QUOTATIONS.EDIT", "QUOTATIONS.CANCEL", "QUOTATIONS.REOPEN",
  "INVOICES.VIEW", "INVOICES.CANCEL",
  "DELIVERY_NOTES.VIEW", "SALES_OVERVIEW.VIEW",
  "REPORTS.VIEW", "QUOTATION_REPORT.VIEW", "SALES_SUMMARY.VIEW",
]
const SALES_ADMIN: PermissionKey[] = [
  ...SALES_TEAM, ...EVERY_ADMIN,
  "CUSTOMERS.DELETE", "QUOTATIONS.CONFIRM_CREDIT", "QUOTATIONS.DELETE", "QUOTATIONS.RESTORE",
]

const PROCUREMENT_TEAM: PermissionKey[] = [
  ...EVERYONE,
  "SUPPLIERS.CREATE", "SUPPLIERS.EDIT",
  "PRODUCT_SYNC.VIEW", "PRODUCT_SYNC.CHECK", "PRODUCT_SYNC.SYNC",
  "INTERNAL_REQUISITIONS.VIEW", "INTERNAL_REQUISITIONS.CREATE", "INTERNAL_REQUISITIONS.EDIT",
  "PURCHASE_ORDERS.VIEW", "PURCHASE_ORDERS.CREATE", "PURCHASE_ORDERS.EDIT",
  "GOODS_RECEIVED_NOTES.VIEW", "PURCHASE_OVERVIEW.VIEW",
]
const PROCUREMENT_ADMIN: PermissionKey[] = [
  ...PROCUREMENT_TEAM, ...EVERY_ADMIN,
  "PRODUCTS.CREATE", "PRODUCTS.DELETE", "PRODUCTS.ADJUST_STOCK",
  "CATEGORY.CREATE", "CATEGORY.EDIT", "CATEGORY.DELETE",
  "ACCESSORIES.CREATE", "ACCESSORIES.EDIT", "ACCESSORIES.DELETE",
  "SUPPLIERS.DELETE", "INTERNAL_REQUISITIONS.CANCEL", "PURCHASE_ORDERS.CANCEL",
]

const WAREHOUSE_TEAM: PermissionKey[] = [
  ...EVERYONE,
  "SERIAL_ITEMS.VIEW",
  "INVOICES.VIEW", "INVOICES.ADD_SERIALS", "INVOICES.SET_PREPARER", "INVOICES.FINALIZE",
  "DELIVERY_NOTES.VIEW", "DELIVERY_NOTES.SET_VERIFIER", "DELIVERY_NOTES.SET_ISSUER", "DELIVERY_NOTES.SET_DISPATCH", "DELIVERY_NOTES.CONFIRM_DELIVERED",
  "INTERNAL_REQUISITIONS.VIEW", "INTERNAL_REQUISITIONS.CREATE", "INTERNAL_REQUISITIONS.EDIT",
  "PURCHASE_ORDERS.VIEW", "GOODS_RECEIVED_NOTES.VIEW", "GOODS_RECEIVED_NOTES.CREATE", "GOODS_RECEIVED_NOTES.ADD_SERIALS",
  "STOCK_TRANSFERS.VIEW", "STOCK_TRANSFERS.SEND", "STOCK_TRANSFERS.RECEIVE",
  "WARRANTY_INVOICES.VIEW", "WARRANTY_INVOICES.ADD_SERIALS", "WARRANTY_INVOICES.FINALIZE",
]
const WAREHOUSE_ADMIN: PermissionKey[] = [
  ...WAREHOUSE_TEAM, ...EVERY_ADMIN,
  "PRODUCTS.ADJUST_STOCK", "SERIAL_ITEMS.EDIT",
]

const TECHNICAL_TEAM: PermissionKey[] = [
  ...EVERYONE,
  "SERIAL_ITEMS.VIEW", "INVOICES.VIEW", "DELIVERY_NOTES.VIEW",
  "REPAIR_RECEIVED_NOTES.VIEW", "REPAIR_RECEIVED_NOTES.CREATE", "REPAIR_RECEIVED_NOTES.EDIT", "REPAIR_RECEIVED_NOTES.CONFIRM",
  "REPAIRS.VIEW", "REPAIRS.CREATE", "REPAIRS.EDIT", "REPAIRS.COMPLETE",
  "REPAIR_INVOICES.VIEW", "REPAIR_INVOICES.CREATE", "REPAIR_INVOICES.EDIT",
  "TROUBLESHOOTS.VIEW", "TROUBLESHOOTS.CREATE", "TROUBLESHOOTS.EDIT", "TROUBLESHOOTS.CONFIRM_REPLACEMENT", "TROUBLESHOOTS.SEND_EMAIL",
  "WARRANTY_INVOICES.VIEW", "WARRANTY_INVOICES.CREATE", "WARRANTY_INVOICES.EDIT",
]
const TECHNICAL_ADMIN: PermissionKey[] = [
  ...TECHNICAL_TEAM, ...EVERY_ADMIN,
  "REPAIR_RECEIVED_NOTES.CANCEL", "REPAIR_RECEIVED_NOTES.CANCEL_COMPLETED", "REPAIR_RECEIVED_NOTES.REOPEN",
  "REPAIRS.NO_CHARGE", "REPAIRS.REOPEN", "REPAIR_INVOICES.CHANGE_PRICES",
  "TROUBLESHOOTS.RESEND_EMAIL", "TROUBLESHOOTS.SET_FEE", "TROUBLESHOOTS.CANCEL", "TROUBLESHOOTS.DELETE",
  "WARRANTY_INVOICES.CHANGE_FEE", "WARRANTY_INVOICES.CANCEL",
]

// Holds the five team admins' permissions only because the new ERP lets nobody manage a role that may do more than their own.
const SYSTEM_ADMIN: PermissionKey[] = [
  ...FINANCE_ADMIN, ...SALES_ADMIN, ...PROCUREMENT_ADMIN, ...WAREHOUSE_ADMIN, ...TECHNICAL_ADMIN,
  "USERS.VIEW", "USERS.CREATE", "USERS.EDIT",
  "ROLES.VIEW", "ROLES.CREATE", "ROLES.EDIT",
  "WAREHOUSES.VIEW", "WAREHOUSES.CREATE", "WAREHOUSES.EDIT", "WAREHOUSES.DELETE",
]

// Sees everything and approves, but makes nothing, so nobody approves their own document.
const MANAGEMENT: PermissionKey[] = [
  ...PERMISSION_DEFINITIONS.filter((p) => p.permissionCode === "VIEW" && !isSuperAdminOnly(p.key)).map((p) => p.key),
  "INTERNAL_REQUISITIONS.APPROVE", "INTERNAL_REQUISITIONS.REJECT",
  "PURCHASE_ORDERS.APPROVE", "PURCHASE_ORDERS.REJECT",
  "STOCK_TRANSFERS.APPROVE", "STOCK_TRANSFERS.REJECT",
  "INVOICES.APPROVE_CANCEL", "INVOICES.REJECT_CANCEL", "INVOICES.CANCEL_FINALIZED",
  "WARRANTY_INVOICES.CANCEL", "WARRANTY_INVOICES.REVERSE_ISSUE",
]

export const ROLES: Record<RoleName, Role> = {
  // Under the Super Admin, so that no System Admin can change a director's role or password.
  Management: {
    group: "Management", managedBy: "Super Admin", permissions: MANAGEMENT,
    description: "The directors. They see everything except the Super Admin's settings, and approve or reject requisitions, purchase orders, stock transfers and invoice cancellations. They make no documents, so nobody approves their own.",
  },
  "System Admin": {
    group: "System administration", managedBy: "Super Admin", permissions: SYSTEM_ADMIN,
    description: "Adds and changes people, roles and warehouses. Also has everything the five team admins have, only because the ERP lets nobody manage a role that may do more than their own. Not meant for daily work.",
  },
  "Finance Admin": {
    group: "Finance", isTeamAdmin: true, managedBy: "System Admin", permissions: FINANCE_ADMIN,
    description: "Does everything the Finance Team does. Also undoes payment and credit confirmations, reopens cancelled quotations and cancels repair invoices. Changes product prices and creates stock transfers.",
  },
  "Finance Team": {
    group: "Finance", managedBy: "Finance Admin", permissions: FINANCE_TEAM,
    description: "Confirms payments on quotations, and payments and credit on repair and warranty invoices. Makes sales invoices from confirmed quotations and asks for their cancellation. Finalizes repair invoices.",
  },
  "Sales Admin": {
    group: "Sales", isTeamAdmin: true, managedBy: "System Admin", permissions: SALES_ADMIN,
    description: "Does everything the Sales Team does. Also confirms credit, and deletes customers and quotations. Changes product prices and creates stock transfers.",
  },
  "Sales Team": {
    group: "Sales", managedBy: "Sales Admin", permissions: SALES_TEAM,
    description: "Adds customers and makes quotations, cancels and reopens them, and asks for invoice cancellations. Can't change a product's price or confirm payment or credit.",
  },
  "Procurement Admin": {
    group: "Procurement", isTeamAdmin: true, managedBy: "System Admin", permissions: PROCUREMENT_ADMIN,
    description: "Does everything the Procurement Team does. Also adds and deletes products, categories and accessories, adjusts stock, and cancels requisitions and purchase orders. Changes product prices and creates stock transfers.",
  },
  "Procurement Team": {
    group: "Procurement", managedBy: "Procurement Admin", permissions: PROCUREMENT_TEAM,
    description: "Adds suppliers and makes requisitions and purchase orders. Brings in product changes from Contentful.",
  },
  "Warehouse Admin": {
    group: "Warehouse", isTeamAdmin: true, managedBy: "System Admin", permissions: WAREHOUSE_ADMIN,
    description: "Does everything the Warehouse Team does. Also adjusts stock and corrects serial items. Changes product prices and creates stock transfers.",
  },
  "Warehouse Team": {
    group: "Warehouse", managedBy: "Warehouse Admin", permissions: WAREHOUSE_TEAM,
    description: "Scans serial numbers, finalizes sales and warranty invoices, and handles delivery notes. Makes requisitions, records received goods, and sends and receives stock transfers.",
  },
  "Technical Admin": {
    group: "Technical", isTeamAdmin: true, managedBy: "System Admin", permissions: TECHNICAL_ADMIN,
    description: "Does everything the Technical Team does. Also cancels and reopens repair jobs, changes repair prices and warranty fees, and cancels warranty claims and invoices. Changes product prices and creates stock transfers.",
  },
  "Technical Team": {
    group: "Technical", managedBy: "Technical Admin", permissions: TECHNICAL_TEAM,
    description: "Takes items in for repair, repairs them and handles warranty claims. Makes the repair and warranty invoices; Finance confirms their payment.",
  },
}

// ─── People ─────────────────────────────────────────────────────────────────

export interface Person {
  name: string
  email: string
  role: RoleName
  signIn: boolean // false: kept only because documents name them
  oldEmails: string[] // the old accounts whose work is this person's; none = only named on documents
  typedNames?: string[] // names of this person on old documents, other than the accounts' own
}

export const PEOPLE: Person[] = [
  { name: "Nuwan Goonewardena", email: "nuwan@gundapower.com", role: "Management", signIn: true, oldEmails: ["nuwan_g@live.com"] },
  { name: "Cao Wenhui", email: "tracy@gundapower.com", role: "Management", signIn: true, oldEmails: ["tracy@gundapower.com"] },
  { name: "Nirash Goonewardena", email: "nirash@gundapower.com", role: "Management", signIn: true, oldEmails: ["nirash@gundapower.com"] },

  { name: "Methindu Muhandiram", email: "methindu@gundapower.com", role: "System Admin", signIn: true, oldEmails: ["methindu@nugo.lk"] },
  { name: "Madhawa Rathnayaka", email: "madhawa@gundapower.com", role: "System Admin", signIn: true, oldEmails: ["madhawa@gundapower.com"] },

  { name: "Tyronne Don Paul", email: "tyronne@gundapower.com", role: "Finance Admin", signIn: true, oldEmails: ["tyronne@gundapower.com"] },
  { name: "Harsha Tharindu", email: "harsha@gundapower.com", role: "Finance Team", signIn: true, oldEmails: ["kpremiya@gmail.com", "accounts-4@gundapower.com"], typedNames: ["Premiya"] },
  { name: "Nayani Perera", email: "nayani@gundapower.com", role: "Finance Team", signIn: true, oldEmails: ["nayani@gundapower.com"] },
  { name: "Sandun Udara", email: "sandun@gundapower.com", role: "Finance Team", signIn: true, oldEmails: ["accounts-5@gundapower.com"] },
  { name: "Maneesha Bambarenda", email: "maneesha@gundapower.com", role: "Finance Team", signIn: true, oldEmails: ["accounts-6@gundapower.com"] },
  { name: "Nimesha Hasanthi", email: "nimesha@gundapower.com", role: "Finance Team", signIn: false, oldEmails: ["accounts-3@gundapower.com"] },
  { name: "Rukshan Perera", email: "rukshan@gundapower.com", role: "Finance Team", signIn: false, oldEmails: ["rukshan@gundapower.com"] },
  { name: "Ushani Tharaka", email: "ushani@gundapower.com", role: "Finance Team", signIn: false, oldEmails: ["ex-accounts@(gundapower).com"] },
  { name: "Charuni Perera", email: "charuni@gundapower.com", role: "Finance Team", signIn: false, oldEmails: ["charuni@gundapower.com"] },
  { name: "Gayan Perera", email: "gayan@gundapower.com", role: "Finance Team", signIn: false, oldEmails: ["gayan@gundapower.com"] },
  { name: "Dilhara Madushani", email: "dilhara@gundapower.com", role: "Finance Team", signIn: false, oldEmails: ["dilhara@gundapower.com"] },

  { name: "Sumith Gilbert", email: "sumith@gundapower.com", role: "Sales Admin", signIn: true, oldEmails: ["sumith@gundapower.com", "sumithgilbert@gmail.com"] },
  { name: "Rashmi Lawanya", email: "rashmi@gundapower.com", role: "Sales Team", signIn: true, oldEmails: ["rashmi@gundapower.com"] },
  { name: "Raj Duran", email: "raj@gundapower.com", role: "Sales Team", signIn: true, oldEmails: ["raj@gundapower.com"], typedNames: ["Duran Kid Rajasekaran"] },
  { name: "Dhananjana Anthony", email: "dhananjana@gundapower.com", role: "Sales Team", signIn: true, oldEmails: ["dhananjana@gundapower.com"] },
  { name: "Chiran Hemara", email: "chiran@gundapower.com", role: "Sales Team", signIn: true, oldEmails: ["chiran@gundapower.com"] },
  { name: "Natasha Mendis", email: "natasha@gundapower.com", role: "Sales Team", signIn: true, oldEmails: ["natasha@gundapower.com"] },
  { name: "Damith Hemantha", email: "damith@gundapower.com", role: "Sales Team", signIn: false, oldEmails: ["stores@gundapower.com"], typedNames: ["Damith Pushpasiri"] },
  { name: "Thilini Priyadarshika", email: "thilini@gundapower.com", role: "Sales Team", signIn: false, oldEmails: ["thilini@gundapower.com"] },
  { name: "Chanuthi Gamage", email: "chanuthi@gundapower.com", role: "Sales Team", signIn: false, oldEmails: ["chanuthi@gundapower.com"] },

  { name: "Dilhani Perera", email: "dilhani@gundapower.com", role: "Procurement Admin", signIn: true, oldEmails: ["accounts-1@gundapower.com"] },
  { name: "Chamali Lakshika", email: "chamali@gundapower.com", role: "Procurement Team", signIn: true, oldEmails: ["procurement.department@gundapower.com"] },

  { name: "John Fernando", email: "john@gundapower.com", role: "Warehouse Admin", signIn: true, oldEmails: ["john@gundapower.com", "warehouse@gundapower.com"] },
  { name: "Dinusha Rathnayaka", email: "dinusha@gundapower.com", role: "Warehouse Team", signIn: true, oldEmails: ["dinusha@gundapower.com"], typedNames: ["Dinusha"] },
  { name: "Kavindu Karunanayaka", email: "kavindu@gundapower.com", role: "Warehouse Team", signIn: true, oldEmails: [], typedNames: ["Kavindu"] },
  { name: "Vidurshan Palanyandy", email: "vidurshan@gundapower.com", role: "Warehouse Team", signIn: true, oldEmails: [], typedNames: ["Vidurshan", "Palanyandy Vidurshan"] },
  { name: "Lavishka Dissanayake", email: "lavishka@gundapower.com", role: "Warehouse Team", signIn: true, oldEmails: [], typedNames: ["Lavishka"] },
  { name: "Rajarathnam Niroshan", email: "rajarathnam@gundapower.com", role: "Warehouse Team", signIn: true, oldEmails: [] },
  { name: "Santhosh Kumar", email: "santhosh@gundapower.com", role: "Warehouse Team", signIn: false, oldEmails: [], typedNames: ["Santhosh"] },

  { name: "Thilina Weerasinghe", email: "thilina@gundapower.com", role: "Technical Admin", signIn: true, oldEmails: ["thilina@gundapower.com"], typedNames: ["thilina"] },
  { name: "Sebastian Edison", email: "edison@gundapower.com", role: "Technical Team", signIn: true, oldEmails: ["edison@gundapower.com"], typedNames: ["edison"] },
  { name: "Yohan Maduranga", email: "yohan@gundapower.com", role: "Technical Team", signIn: true, oldEmails: ["yohan@gundapower.com"] },
  { name: "Chandana Edirisooriya", email: "chandana@gundapower.com", role: "Technical Team", signIn: true, oldEmails: ["chandana@gundapower.com"], typedNames: ["chandana"] },
  { name: "Chaminda Pushpakumara", email: "chaminda@gundapower.com", role: "Technical Team", signIn: false, oldEmails: ["chaminda@gundapower.com"], typedNames: ["chaminda"] },
]

export const SUPER_ADMIN_EMAIL = "gpadminit@gundapower.com"
export const SYSTEM_BOT = { name: "System Bot", email: "system@gundapower.com", description: "The ERP's own automatic work. Nobody signs in with it." }

// Old accounts that get no user. No document names them.
export const LEFT_OUT = [
  "mark@gundapower.com",
  "charith@gundapower.com",
  "dushannw123@gmail.com",
  "mahelalaksang@gmail.com",
  "himath@nugo.lk",
]

// An old account whose person isn't known. It gets no user; `step` decides who the document shows.
export const UNKNOWN_PERSON = { name: "Sajana Gamage", oldEmail: "sajana@nugo.lk", where: "invoices.finalizedBy", document: "GP-19142", step: 6 }

// Written where a person belongs, but not a person: these documents get no user from it.
export const NOT_PEOPLE = ["Dorment-Clients", "TEST"]
