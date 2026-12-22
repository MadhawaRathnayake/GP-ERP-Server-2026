import { PERMISSION_DEFINITIONS, isSuperAdminOnly, type PermissionKey } from "#security/permissions.js"
import { createdAtOf, readCollection, type OldRecord } from "./old-erp.backup.js"
import { day, table } from "./old-erp.markdown.js"
import { LEFT_OUT, NOT_PEOPLE, PEOPLE, ROLES, SUPER_ADMIN_EMAIL, SYSTEM_BOT, UNKNOWN_PERSON } from "./old-erp.users.decisions.js"
import { checkRoles, earliest, latest, resolvePeople, type OldAccount, type Work } from "./old-erp.users.rules.js"

// Every old field that names a person, and the new column it fills. `done` is what the person did, in the owner's words,
// and `date` the field telling when.
const PEOPLE_FIELDS: { collection: string; field: string; done: string; date: string; by: "id" | "name"; to: string }[] = [
  { collection: "customers", field: "salesPerson", done: "customers looked after", date: "", by: "name", to: "Customer.salesPersonId" },
  { collection: "quotations", field: "uploader", done: "quotations made", date: "createdAt", by: "id", to: "Quotation.createdBy, salesManagerId" },
  { collection: "quotations", field: "creditConfirmedBy", done: "credits confirmed", date: "creditConfirmedTime", by: "id", to: "Quotation.confirmedById" },
  { collection: "quotations", field: "paymentConfirmedBy", done: "payments confirmed", date: "paymentReceivedTime", by: "id", to: "Quotation.confirmedById" },
  { collection: "quotations", field: "approvedBy", done: "quotations approved", date: "approvedAt", by: "id", to: "To decide in step 5" },
  { collection: "quotations", field: "salesManager", done: "quotations as sales manager", date: "date", by: "name", to: "Quotation.salesManagerId" },
  { collection: "invoices", field: "uploader", done: "invoices made", date: "date", by: "id", to: "Invoice.createdBy, salesManagerId" },
  { collection: "invoices", field: "finalizedBy", done: "invoices finalized", date: "finalizedAt", by: "id", to: "Invoice.finalizedBy" },
  { collection: "invoices", field: "cancelledBy", done: "invoices cancelled", date: "cancelledAt", by: "id", to: "Invoice.cancelledBy" },
  { collection: "invoices", field: "cancelRequestedBy", done: "invoice cancellations asked for", date: "date", by: "name", to: "Invoice.cancelRequestedBy" },
  { collection: "invoices", field: "itemPreparerName", done: "invoices prepared", date: "date", by: "name", to: "Invoice.itemPreparerId" },
  { collection: "invoices", field: "salesManager", done: "invoices as sales manager", date: "date", by: "name", to: "Invoice.salesManagerId" },
  { collection: "deliverynotes", field: "itemVerifierName", done: "delivery notes verified", date: "date", by: "name", to: "DeliveryNote.itemVerifierId" },
  { collection: "deliverynotes", field: "itemIssuerName", done: "delivery notes issued", date: "date", by: "name", to: "DeliveryNote.itemIssuerId" },
  { collection: "deliverynotes", field: "warehousePersonName", done: "delivery notes as warehouse person", date: "date", by: "name", to: "To decide in step 7" },
  { collection: "internalrequisitions", field: "preparedBy", done: "requisitions made", date: "_id", by: "id", to: "InternalRequisition.createdBy" },
  { collection: "internalrequisitions", field: "cancelledBy", done: "requisitions cancelled", date: "_id", by: "id", to: "InternalRequisition.cancelledBy" },
  { collection: "purchaseorders", field: "uploader", done: "purchase orders made", date: "_id", by: "id", to: "PurchaseOrder.createdBy" },
  { collection: "purchaseorders", field: "approvedBy", done: "purchase orders approved", date: "_id", by: "id", to: "Approval.createdBy" },
  { collection: "purchaseorders", field: "cancelledBy", done: "purchase orders cancelled", date: "_id", by: "id", to: "PurchaseOrder.cancelledBy" },
  { collection: "grns", field: "preparedBy", done: "GRNs made", date: "_id", by: "id", to: "GoodsReceivedNote.createdBy" },
  { collection: "grns", field: "approvedBy", done: "GRNs approved", date: "_id", by: "id", to: "To decide in step 8" },
  { collection: "paymentreceipts", field: "uploader", done: "payment receipts made", date: "_id", by: "id", to: "No table yet (step 9)" },
  { collection: "creditnotes", field: "uploader", done: "credit notes made", date: "_id", by: "id", to: "No table yet (step 9)" },
  { collection: "repairreceivednotes", field: "receivedBy", done: "repair items received", date: "_id", by: "id", to: "RepairReceivedNote.receivedById" },
  { collection: "repairreceivednotes", field: "createdBy", done: "repair received notes made", date: "_id", by: "id", to: "RepairReceivedNote.createdBy" },
  { collection: "repairs", field: "technician", done: "repairs as technician", date: "_id", by: "id", to: "Repair.technicianId" },
  { collection: "repairs", field: "createdBy", done: "repairs made", date: "_id", by: "id", to: "Repair.createdBy" },
  { collection: "troubleshootings", field: "uploader", done: "troubleshoots made", date: "_id", by: "id", to: "Troubleshoot.createdBy" },
  { collection: "issuereplacements", field: "techTeam", done: "replacement issues handled", date: "createdAt", by: "name", to: "No table yet (step 11)" },
]
const doneIn = new Map(PEOPLE_FIELDS.map((f) => [`${f.collection}.${f.field}`, f.done]))

// The uploader's name and email, saved again on the same troubleshoot: checked against the uploader, not moved.
const UPLOADER_COPIES = ["userName", "userEmail"] as const
// Other names saved with these accounts' own email and id.
const UPLOADER_OTHER_NAMES: Record<string, string> = { "edison@gundapower.com": "S Edison", "chandana@gundapower.com": "E Chandana" }

// What one person shouldn't do both sides of.
const MAKE_AND_APPROVE: [string, PermissionKey, PermissionKey][] = [
  ["Internal requisition: make and approve", "INTERNAL_REQUISITIONS.CREATE", "INTERNAL_REQUISITIONS.APPROVE"],
  ["Purchase order: make and approve", "PURCHASE_ORDERS.CREATE", "PURCHASE_ORDERS.APPROVE"],
  ["Stock transfer: make and approve", "STOCK_TRANSFERS.CREATE", "STOCK_TRANSFERS.APPROVE"],
  ["Invoice cancellation: ask for and approve", "INVOICES.CANCEL", "INVOICES.APPROVE_CANCEL"],
  ["Quotation: make and confirm credit", "QUOTATIONS.CREATE", "QUOTATIONS.CONFIRM_CREDIT"],
  ["Quotation: make and confirm payment", "QUOTATIONS.CREATE", "QUOTATIONS.CONFIRM_PAYMENT"],
  ["Sales invoice: make and finalize", "INVOICES.CREATE", "INVOICES.FINALIZE"],
  ["Repair invoice: make and confirm payment", "REPAIR_INVOICES.CREATE", "REPAIR_INVOICES.CONFIRM_PAYMENT"],
  ["Warranty invoice: make and confirm payment", "WARRANTY_INVOICES.CREATE", "WARRANTY_INVOICES.CONFIRM_PAYMENT"],
  ["Quotation: confirm payment, and make its invoice", "QUOTATIONS.CONFIRM_PAYMENT", "INVOICES.CREATE"],
  ["Stock transfer: send and receive", "STOCK_TRANSFERS.SEND", "STOCK_TRANSFERS.RECEIVE"],
  ["Purchase order, and adjusting stock", "PURCHASE_ORDERS.CREATE", "PRODUCTS.ADJUST_STOCK"],
  ["Internal requisition, and the goods received on it", "INTERNAL_REQUISITIONS.CREATE", "GOODS_RECEIVED_NOTES.CREATE"],
  ["Purchase order, and the goods received on it", "PURCHASE_ORDERS.CREATE", "GOODS_RECEIVED_NOTES.CREATE"],
]

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

/** An account without its password and sign-in tokens: those never leave this function. */
function toAccount({ password: _password, tokens, ...user }: OldRecord): OldAccount {
  const signIns = (Array.isArray(tokens) ? tokens : []).flatMap((entry: { token?: string }) => {
    try {
      const { iat } = JSON.parse(Buffer.from(entry.token?.split(".")[1] ?? "", "base64url").toString()) as { iat?: number }
      return iat ? [new Date(iat * 1000)] : []
    } catch {
      return []
    }
  })
  return {
    id: user._id,
    name: text(user.name),
    email: text(user.email),
    phone: text(user.phone) || null,
    lastSignIn: latest(signIns),
    work: new Map(),
  }
}

const addTo = (counts: Map<string, number> | undefined, key: string) => counts?.set(key, (counts.get(key) ?? 0) + 1)

async function readPeople(dir: string) {
  const accounts: OldAccount[] = []
  await readCollection(dir, "users", (record) => accounts.push(toAccount(record)))
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const typedWork = new Map<string, Map<string, Work>>()
  const unknownIds = new Map<string, number>()
  const fieldCounts = new Map<string, number>()
  const uploaderCopies = new Map<string, number>()

  const read = (collection: string) => {
    const fields = PEOPLE_FIELDS.filter((f) => f.collection === collection)
    return readCollection(dir, collection, (record) => {
      if (collection === "troubleshootings") {
        const uploader = byId.get(text(record.uploader))
        const expected = { userEmail: [uploader?.email], userName: [uploader?.name, UPLOADER_OTHER_NAMES[uploader?.email ?? ""]] }
        for (const field of UPLOADER_COPIES.filter((f) => text(record[f]))) {
          addTo(fieldCounts, `${collection}.${field}`)
          if (expected[field].includes(text(record[field]))) addTo(uploaderCopies, `${collection}.${field}`)
        }
      }
      for (const { field, date, by } of fields) {
        const value = text(record[field])
        if (!value) continue
        const where = `${collection}.${field}`
        addTo(fieldCounts, where)
        const work = by === "id" ? byId.get(value)?.work : (typedWork.get(value) ?? typedWork.set(value, new Map()).get(value))
        if (!work) {
          unknownIds.set(`${where}: ${value}`, (unknownIds.get(`${where}: ${value}`) ?? 0) + 1)
          continue
        }
        const at = date === "_id" ? createdAtOf(record._id) : record[date] instanceof Date ? record[date] : null
        const before = work.get(where)
        work.set(where, { count: (before?.count ?? 0) + 1, first: earliest([before?.first ?? null, createdAtOf(record._id)]), last: latest([before?.last ?? null, at]) })
      }
    })
  }
  await Promise.all([...new Set(PEOPLE_FIELDS.map((f) => f.collection))].map(read))
  return { accounts, typedWork, unknownIds, fieldCounts, uploaderCopies }
}

/** "invoices made 12, credits confirmed 3", the largest first. */
const workText = (work: Map<string, Work>) =>
  [...work].sort((a, b) => b[1].count - a[1].count).map(([where, { count }]) => `${doneIn.get(where) ?? where} ${count}`).join(", ") || "none"

const signInDay = (date: Date | null) => (date ? day(date) : "no saved sign-in")

/** The people of the new ERP as the backup and the decisions give them, and everything that doesn't fit. */
export async function readUsers(dir: string) {
  const { accounts, typedWork, unknownIds, fieldCounts, uploaderCopies } = await readPeople(dir)
  const { resolved, problems } = resolvePeople(accounts, typedWork, PEOPLE, LEFT_OUT, UNKNOWN_PERSON)
  problems.push(...checkRoles(PEOPLE, ROLES))
  for (const [where, count] of unknownIds) problems.push(`${count} records name an account that doesn't exist (${where}).`)

  for (const { person, since } of resolved) if (!since) problems.push(`Nothing in the backup tells since when ${person.name} is here.`)
  for (const field of UPLOADER_COPIES) {
    const where = `troubleshootings.${field}`
    const different = (fieldCounts.get(where) ?? 0) - (uploaderCopies.get(where) ?? 0)
    if (different > 0) problems.push(`${different} troubleshoots have another person in ${field} than their uploader.`)
  }
  return { accounts, typedWork, fieldCounts, uploaderCopies, resolved, problems }
}

/** Step 1: the users and roles of the new ERP, and the proof that every name on a document reaches a user. */
export async function users(dir: string) {
  const { accounts, typedWork, fieldCounts, uploaderCopies, resolved, problems } = await readUsers(dir)

  // Proof that no document lost its person: what the people hold together is what the collections hold.
  const held = new Map(uploaderCopies)
  for (const { work } of resolved) for (const [where, { count }] of work) held.set(where, (held.get(where) ?? 0) + count)
  for (const name of NOT_PEOPLE) for (const [where, { count }] of typedWork.get(name) ?? []) held.set(where, (held.get(where) ?? 0) + count)

  for (const [where, { count }] of accounts.find((a) => a.email === UNKNOWN_PERSON.oldEmail)?.work ?? []) held.set(where, (held.get(where) ?? 0) + count)

  const personOf = new Map(resolved.flatMap((r) => r.accounts.map((a) => [a.id, r.person] as const)))
  const signIns = PEOPLE.filter((p) => p.signIn).length
  const roles = Object.entries(ROLES)
  const groups = [...new Set(roles.map(([, role]) => role.group))]
  const cell = (key: PermissionKey, permissions: PermissionKey[]) => (permissions.includes(key) ? "yes" : "")

  const document = [
    "# Step 1: roles and users",
    "",
    `The new ERP gets ${PEOPLE.length} people from the old one: ${signIns} sign in, ${PEOPLE.length - signIns} are kept only because old documents name them. All are in the Main Branch (01). The owner decided the people and their roles.`,
    "",
    `**Problems found:** ${problems.length === 0 ? "none." : ""}`,
    ...problems.map((p) => `- ${p}`),
    "",
    "## People",
    "",
    "Each team has one admin; the rest are its team. Everybody who signs in gets a new password, because the old ones can't be moved.",
    "",
    ...groups.flatMap((group) => [
      `### ${group}`,
      "",
      table(
        ["Name", "Role", "Email", "Signs in", "Old accounts and other names that become this person"],
        resolved
          .filter((r) => ROLES[r.person.role].group === group)
          .map(({ person, accounts: own }) => [
            person.name,
            person.role,
            person.email,
            person.signIn ? "Yes" : "No, history only",
            [...own.map((a) => `${a.name} (${a.email})`), ...(person.typedNames ?? []).map((name) => `"${name}"`)].join(", ") || "none: only their name on documents",
          ]),
      ),
      "",
    ]),
    "### Accounts that are not a person",
    "",
    table(["Name", "Email", "Used for"], [
      ["Super Admin", SUPER_ADMIN_EMAIL, "The one account above every role, linked to nobody. Made by the setup, not by the import"],
      [SYSTEM_BOT.name, SYSTEM_BOT.email, "The name under which the new ERP records its automatic work. Deactivated, so nobody can sign in with it, and its role has no permissions"],
    ]),
    "",
    "## Left out",
    "",
    `These old accounts get no user, and no document names them: ${accounts.filter((a) => LEFT_OUT.includes(a.email)).map((a) => `${a.name} (${a.email})`).join(", ")}.`,
    "",
    "## Still open",
    "",
    `- **Who finalized ${UNKNOWN_PERSON.document}?** The old account says ${UNKNOWN_PERSON.name} (${UNKNOWN_PERSON.oldEmail}), but the owner knows nobody with that name. The account gets no user; step ${UNKNOWN_PERSON.step} (invoices) must decide who the invoice shows.`,
    "- **A price on one document.** The Sales Team can give a special price on a quotation line, and the Finance Team can change a line's price on a draft invoice. The product's own price stays as it is. No permission stops only the price: that needs a change in the new ERP.",
    "",
    "## Before the first day",
    "",
    "The Super Admin does these in the new ERP:",
    "",
    "1. **First passwords.** Nobody knows the password an imported user starts with. Open each person who signs in under Admin, Users, set a password of at least 8 characters and hand it over privately. They can change it themselves afterwards.",
    "2. **Admin, Dropdowns.** Five lists start empty, and the work stops without them: sales manager (quotations), item preparer (finalizing invoices), item verifier and item issuer (delivery notes), technician (repair notes and repairs).",
    "3. **Admin, Approvals.** Leave them switched on. The separation below depends on it.",
    "",
    "## What each role may do",
    "",
    "\"Managed by\" is only the order of the roles: a role may do no more than the one above it. The team admins can't add or change people; the System Admins do that. Only the five team admins should change prices and create stock transfers: the System Admins have those permissions only to manage the admins' roles.",
    "",
    table(["Role", "Managed by", "In short"], roles.map(([name, role]) => [name, role.managedBy, role.description])),
    "",
    "The Super Admin may do everything. A line without any \"yes\" is for the Super Admin alone; those marked reserved, only the Super Admin can ever give to another role.",
    "",
    table(
      ["Permission", "Allows", ...roles.map(([name]) => name)],
      PERMISSION_DEFINITIONS.map((p) => [isSuperAdminOnly(p.key) ? `${p.key} (reserved)` : p.key, p.description, ...roles.map(([, role]) => cell(p.key, role.permissions))]),
    ),
    "",
    "Two facts behind the table: only the Super Admin can make an invoice without a quotation; and a finalized invoice can be cancelled only while the approval of cancellations is switched on (one person asks, a director approves). Switched off, nobody but the Super Admin could cancel one.",
    "",
    "### Where one person could do both sides",
    "",
    "Where a director approves, that holds only while the approval is switched on in Admin, Approvals. Switched off, the document is approved by itself.",
    "",
    table(
      ["Both sides of", "Roles that could"],
      MAKE_AND_APPROVE.map(([what, make, approve]) => [
        what,
        roles.filter(([, role]) => role.permissions.includes(make) && role.permissions.includes(approve)).map(([name]) => name).join(", ") || "none",
      ]),
    ),
    "",
    "A delivery note's verifier and issuer: the new ERP itself refuses the same person for both, unless that is switched off for a warehouse.",
    "",
    "## Proof",
    "",
    "### Every name on a document reaches a user",
    "",
    table(
      ["Old field", "New column", "In the backup", "Accounted for", "Check"],
      [
        ...PEOPLE_FIELDS,
        ...UPLOADER_COPIES.map((field) => ({ collection: "troubleshootings", field, to: "Not moved: a copy of the uploader on the same record" })),
      ].map(({ collection, field, to }) => {
        const where = `${collection}.${field}`
        const total = fieldCounts.get(where) ?? 0
        return [where, to, total, held.get(where) ?? 0, total !== (held.get(where) ?? 0) ? "**DIFFERENT**" : where === UNKNOWN_PERSON.where ? `OK, ${UNKNOWN_PERSON.document} still open` : "OK"]
      }),
    ),
    "",
    `Not a person, so these get no user: ${NOT_PEOPLE.map((name) => `"${name}" (${workText(typedWork.get(name) ?? new Map())})`).join("; ")}.`,
    "",
    "`issuereplacements.techTeam` holds only the first names thilina, chandana, edison and chaminda. Each fits one old account only.",
    "",
    "### What each person did in the old ERP",
    "",
    table(["Name", "Last seen", "Work"], resolved.map((r) => [r.person.name, day(r.lastSeen), workText(r.work)])),
    "",
    "### Every old account",
    "",
    table(
      ["Name", "Email", "Made", "Last saved sign-in", "Becomes"],
      accounts.map((a) => [a.name, a.email, day(createdAtOf(a.id)), signInDay(a.lastSignIn), personOf.get(a.id)?.name ?? (LEFT_OUT.includes(a.email) ? "left out" : a.email === UNKNOWN_PERSON.oldEmail ? `open: ${UNKNOWN_PERSON.document}` : "**nobody**")]),
    ),
    "",
    "### How an account is moved",
    "",
    table(["Old field", "New column (User)"], [
      ["_id", "none; the date in it gives createdAt (of the oldest account; for somebody without an account, of the first document that names them)"],
      ["name, email", "name, email, as listed under People"],
      ["password, tokens", "not moved; the new password is random and known to nobody"],
      ["the access settings", "not moved: access comes from the role"],
      ["phone", `no column: ${accounts.filter((a) => a.phone).map((a) => `${personOf.get(a.id)?.name ?? a.name} ${a.phone}`).join(", ")}`],
      ["(none)", "branchId = Main Branch (01), createdBy = the Super Admin, isDeleted = true (deactivated) for history only"],
    ]),
    "",
  ].join("\n")
  return { document, problems }
}
