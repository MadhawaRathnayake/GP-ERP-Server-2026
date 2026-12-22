import { isSuperAdminOnly, type PermissionKey } from "#security/permissions.js"
import { createdAtOf } from "./old-erp.backup.js"
import { EMAIL_DOMAIN, NOT_PEOPLE, SUPER_ADMIN_EMAIL, SYSTEM_BOT, type Person, type Role } from "./old-erp.users.decisions.js"

export interface Work {
  count: number
  first: Date | null // when the oldest of these records was made
  last: Date | null
}

export interface OldAccount {
  id: string
  name: string
  email: string
  phone: string | null
  lastSignIn: Date | null // of those the old ERP still holds: signing out deleted them
  work: Map<string, Work> // by "collection.field"
}

export interface Resolved {
  person: Person
  accounts: OldAccount[]
  work: Map<string, Work> // of the accounts and the typed names together
  since: Date | null // when their oldest account was made; without an account, the first document that names them
  lastSeen: Date | null
}

export const latest = (dates: Iterable<Date | null>) => {
  let last: Date | null = null
  for (const date of dates) if (date && (!last || date > last)) last = date
  return last
}

export const earliest = (dates: Iterable<Date | null>) => {
  let first: Date | null = null
  for (const date of dates) if (date && (!first || date < first)) first = date
  return first
}

/** Every old account and typed name to its person, and everything that doesn't fit. */
export function resolvePeople(accounts: OldAccount[], typedWork: Map<string, Map<string, Work>>, people: Person[], leftOut: string[], unknown?: { oldEmail: string; where: string; document: string }) {
  const problems: string[] = []
  const accountByEmail = new Map(accounts.map((a) => [a.email.toLowerCase(), a]))
  const claimedNames = new Set(NOT_PEOPLE)
  const claimedEmails = new Set<string>()
  const newEmails = new Set<string>()

  for (const email of [SUPER_ADMIN_EMAIL, SYSTEM_BOT.email]) {
    if (accountByEmail.has(email)) problems.push(`The system account ${email} is an old account's.`)
    newEmails.add(email)
  }

  const resolved = people.map((person): Resolved => {
    // The new ERP stores emails in lower case, and an account of the old ERP may be somebody else's.
    const newEmail = person.email.toLowerCase()
    if (newEmails.has(newEmail)) problems.push(`The new email ${newEmail} is given twice.`)
    newEmails.add(newEmail)
    if (accountByEmail.has(newEmail) && !person.oldEmails.includes(newEmail)) problems.push(`The new email ${newEmail} (${person.name}) is another old account's.`)
    if (!newEmail.endsWith(EMAIL_DOMAIN)) problems.push(`The new email ${person.email} isn't a ${EMAIL_DOMAIN} address.`)

    const own: OldAccount[] = []
    for (const email of person.oldEmails) {
      if (claimedEmails.has(email)) problems.push(`The old account ${email} is given to two people.`)
      claimedEmails.add(email)
      const account = accountByEmail.get(email)
      if (account) own.push(account)
      else problems.push(`The old account ${email} (${person.name}) isn't in the backup.`)
    }

    for (const name of person.typedNames ?? []) if (!typedWork.has(name)) problems.push(`The typed name "${name}" (${person.name}) isn't in the backup.`)
    const names = new Set([person.name, ...own.map((a) => a.name), ...(person.typedNames ?? [])])
    const work = new Map<string, Work>()
    const add = (from: Map<string, Work> | undefined) => {
      for (const [where, { count, first, last }] of from ?? []) {
        const sum = work.get(where)
        work.set(where, { count: (sum?.count ?? 0) + count, first: earliest([sum?.first ?? null, first]), last: latest([sum?.last ?? null, last]) })
      }
    }
    for (const account of own) add(account.work)
    for (const name of names) {
      if (typedWork.has(name) && claimedNames.has(name)) problems.push(`The typed name "${name}" is given to two people.`)
      claimedNames.add(name)
      add(typedWork.get(name))
    }

    const lastSeen = latest([...own.map((a) => a.lastSignIn), ...[...work.values()].map((w) => w.last)])
    const since = earliest(own.map((a) => createdAtOf(a.id))) ?? earliest([...work.values()].map((w) => w.first))
    return { person, accounts: own, work, since, lastSeen }
  })

  for (const email of leftOut) {
    if (claimedEmails.has(email)) problems.push(`The old account ${email} is both a user and left out.`)
    claimedEmails.add(email)
    const account = accountByEmail.get(email)
    if (!account) problems.push(`The left out account ${email} isn't in the backup.`)
    else if (account.work.size > 0 || typedWork.has(account.name)) problems.push(`The left out account ${email} is named on documents.`)
  }
  if (unknown) {
    claimedEmails.add(unknown.oldEmail)
    const work = accountByEmail.get(unknown.oldEmail)?.work
    if (work?.size !== 1 || work.get(unknown.where)?.count !== 1) problems.push(`The old account ${unknown.oldEmail} isn't named on ${unknown.document} alone.`)
  }
  for (const account of accounts) if (!claimedEmails.has(account.email)) problems.push(`The old account ${account.email} (${account.name}) has no person.`)
  for (const name of typedWork.keys()) if (!claimedNames.has(name)) problems.push(`The typed name "${name}" has no person.`)
  return { resolved, problems }
}

/** Every team has exactly one admin, and nobody manages a role that may do more than their own (the new ERP refuses it). */
export function checkRoles(people: Pick<Person, "name" | "role">[], roles: Record<string, Role>) {
  const problems: string[] = []
  for (const [name, role] of Object.entries(roles)) {
    const holders = people.filter((p) => p.role === name)
    if (role.isTeamAdmin && holders.length !== 1) problems.push(`${name} must be one person, but is ${holders.map((p) => p.name).join(", ") || "nobody"}.`)
    const reserved = role.permissions.filter(isSuperAdminOnly)
    if (reserved.length > 0) problems.push(`${name} has permissions only the Super Admin gives: ${reserved.join(", ")}.`)
    const manager = roles[role.managedBy]
    const beyond = manager ? role.permissions.filter((key) => !manager.permissions.includes(key)) : []
    if (beyond.length > 0) problems.push(`${name} may do what ${role.managedBy}, who manages it, may not: ${beyond.join(", ")}.`)
  }
  return problems
}

// ─── The import ─────────────────────────────────────────────────────────────

export const SUPER_ADMIN = "Super Admin" // how `managedBy` names the system role, whatever it is called in the database
export const MAIN_BRANCH_CODE = "01"

export interface PlannedRole {
  name: string
  description: string
  managedBy: string
  permissions: string[]
}

export interface PlannedUser {
  name: string
  email: string
  role: string
  isDeleted: boolean // the app's deactivated user, who can't sign in
  createdAt: Date | null // null = when it is imported
}

/** What the new database holds. */
export interface Target {
  systemRoles: number
  roles: Omit<PlannedRole, "description">[] // without the system role
  users: (PlannedUser & { branchCode: string })[]
  permissions: string[] // the keys that exist
}

/** What to add, what is there already but different (left as it is), and what forbids importing. */
export function planImport(roles: PlannedRole[], users: PlannedUser[], target: Target) {
  const problems: string[] = []
  const differences: string[] = []
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  if (target.systemRoles !== 1) problems.push(`There must be one system role, but there are ${target.systemRoles}.`)

  const addRoles = roles.filter((role) => {
    const existing = target.roles.find((r) => same(r.name, role.name))
    if (!existing) return true
    if (existing.managedBy !== role.managedBy) differences.push(`Role ${role.name}: managed by ${existing.managedBy}, planned ${role.managedBy}.`)
    const extra = existing.permissions.filter((key) => !role.permissions.includes(key))
    const missing = role.permissions.filter((key) => !existing.permissions.includes(key))
    if (extra.length > 0) differences.push(`Role ${role.name} also has ${extra.join(", ")}.`)
    if (missing.length > 0) differences.push(`Role ${role.name} doesn't have ${missing.join(", ")}.`)
    return false
  })

  // The new ERP's own rules, checked against what the database will hold.
  const after = new Map([...target.roles, ...addRoles].map((r) => [r.name.toLowerCase(), r]))
  for (const role of addRoles) {
    const unknown = role.permissions.filter((key) => !target.permissions.includes(key))
    if (unknown.length > 0) problems.push(`The database doesn't know ${unknown.join(", ")} (${role.name}).`)
    const reserved = role.permissions.filter((key) => isSuperAdminOnly(key as PermissionKey))
    if (reserved.length > 0) problems.push(`${role.name} has permissions only the Super Admin gives: ${reserved.join(", ")}.`)
    if (role.managedBy === SUPER_ADMIN) continue
    const manager = after.get(role.managedBy.toLowerCase())
    const beyond = role.permissions.filter((key) => !manager?.permissions.includes(key))
    if (!manager) problems.push(`${role.name} is managed by ${role.managedBy}, which doesn't exist.`)
    else if (beyond.length > 0) problems.push(`${role.name} may do what ${role.managedBy}, who manages it, may not: ${beyond.join(", ")}.`)
  }

  const addUsers = users.filter((user) => {
    // By name too: somebody whose email was changed in the app must not be added again.
    const existing = target.users.find((u) => same(u.email, user.email)) ?? target.users.find((u) => same(u.name, user.name))
    if (!existing) {
      if (!after.has(user.role.toLowerCase())) problems.push(`${user.name} has the role ${user.role}, which doesn't exist.`)
      return true
    }
    const compare = (what: string, is: string, planned: string) => {
      if (is !== planned) differences.push(`User ${user.name}: ${what} is ${is}, planned ${planned}.`)
    }
    compare("name", existing.name, user.name)
    compare("email", existing.email, user.email)
    compare("role", existing.role, user.role)
    compare("branch", existing.branchCode, MAIN_BRANCH_CODE)
    compare("status", existing.isDeleted ? "deactivated" : "active", user.isDeleted ? "deactivated" : "active")
    if (user.createdAt) compare("creation date", existing.createdAt?.toISOString() ?? "none", user.createdAt.toISOString())
    return false
  })
  return { addRoles, addUsers, differences, problems }
}
