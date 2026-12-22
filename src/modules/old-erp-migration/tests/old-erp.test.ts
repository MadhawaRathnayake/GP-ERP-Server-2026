import { describe, expect, it } from "vitest"
import { createdAtOf, fromExtendedJson } from "../old-erp.backup.js"
import { COLLECTIONS, STEPS } from "../old-erp.plan.js"
import { PEOPLE, ROLES, type Person, type Role } from "../old-erp.users.decisions.js"
import { checkRoles, planImport, resolvePeople, type OldAccount, type PlannedRole, type PlannedUser, type Target, type Work } from "../old-erp.users.rules.js"

const RECENT = new Date("2026-12-01T00:00:00Z")

const account = (email: string, over: Partial<OldAccount> = {}): OldAccount => ({
  id: email, name: email, email, phone: null, lastSignIn: RECENT, work: new Map(), ...over,
})
const person = (name: string, oldEmails: string[], over: Partial<Person> = {}): Person => ({
  name, email: `${name}@gundapower.com`, role: "Sales Team", signIn: true, oldEmails, ...over,
})
const invoices = (count: number, last = RECENT) => new Map<string, Work>([["invoices.uploader", { count, first: last, last }]])

describe("fromExtendedJson", () => {
  it("keeps numbers as the exact text of the backup", () => {
    expect(fromExtendedJson({ price: { $numberDouble: "129237.29" }, qty: { $numberInt: "6" } })).toEqual({ price: "129237.29", qty: "6" })
  })

  it("reads ids and dates, inside lists too", () => {
    expect(fromExtendedJson([{ _id: { $oid: "ab" }, at: { $date: { $numberLong: "0" } } }])).toEqual([{ _id: "ab", at: new Date(0) }])
  })
})

it("reads an ObjectId's date, and none from another id", () => {
  expect(createdAtOf("62628943c57af1f3d76f8d70")?.toISOString().slice(0, 10)).toBe("2022-04-22")
  expect(createdAtOf("GP-1")).toBeNull()
})

it("plans every collection in a step that exists", () => {
  const steps = new Set<number | null>([null, ...STEPS.map((s) => s.no)])
  for (const plan of Object.values(COLLECTIONS)) expect(steps).toContain(plan.step)
})

describe("resolvePeople", () => {
  it("adds up the work of a person's accounts and typed names", () => {
    const accounts = [account("a@old", { work: invoices(2) }), account("b@old", { work: invoices(3) })]
    const typed = new Map([["Ann P", invoices(4)]])
    const { resolved, problems } = resolvePeople(accounts, typed, [person("Ann", ["a@old", "b@old"], { typedNames: ["Ann P"] })], [])
    expect(problems).toEqual([])
    expect(resolved[0]?.work.get("invoices.uploader")?.count).toBe(9)
  })

  it("reports accounts and names nobody has, and ones given twice", () => {
    const typed = new Map([["Stranger", invoices(1)]])
    const { problems } = resolvePeople([account("a@old"), account("left@old")], typed, [person("Ann", ["a@old"]), person("Bob", ["a@old", "gone@old"])], [])
    expect(problems).toEqual([
      "The old account a@old is given to two people.",
      "The old account gone@old (Bob) isn't in the backup.",
      "The old account left@old (left@old) has no person.",
      'The typed name "Stranger" has no person.',
    ])
  })

  it("leaves out an account only when no document names it", () => {
    const accounts = [account("idle@old"), account("busy@old", { work: invoices(1) }), account("named@old", { name: "Ann" })]
    const { resolved, problems } = resolvePeople(accounts, new Map([["Ann", invoices(1)]]), [person("Ann B", [], { typedNames: ["Ann"] })], ["idle@old", "busy@old", "named@old"])
    expect(resolved).toHaveLength(1)
    expect(problems).toEqual(["The left out account busy@old is named on documents.", "The left out account named@old is named on documents."])
  })

  it("reports a new email outside the company", () => {
    const { problems } = resolvePeople([], new Map(), [person("Ann", [], { email: "ann@gmail.com" })], [])
    expect(problems).toEqual(["The new email ann@gmail.com isn't a @gundapower.com address."])
  })

  it("compares new emails ignoring case, and with other people's old accounts", () => {
    const people = [person("Ann", [], { email: "Office@gundapower.com" }), person("Bob", [], { email: "office@gundapower.com" }), person("Cy", [], { email: "left@gundapower.com" })]
    const { problems } = resolvePeople([account("left@gundapower.com")], new Map(), people, ["left@gundapower.com"])
    expect(problems).toEqual([
      "The new email office@gundapower.com is given twice.",
      "The new email left@gundapower.com (Cy) is another old account's.",
    ])
  })

  it("lets a person keep their own old address", () => {
    const { problems } = resolvePeople([account("ann@gundapower.com")], new Map(), [person("Ann", ["ann@gundapower.com"], { email: "ann@gundapower.com" })], [])
    expect(problems).toEqual([])
  })

  it("reports a typed name that isn't in the backup", () => {
    const { problems } = resolvePeople([], new Map(), [person("Ann", [], { typedNames: ["Anne"] })], [])
    expect(problems).toEqual(['The typed name "Anne" (Ann) isn\'t in the backup.'])
  })

  it("reports an account both a user's and left out, and a left out one that isn't in the backup", () => {
    const { problems } = resolvePeople([account("a@old")], new Map(), [person("Ann", ["a@old"])], ["a@old", "gone@old"])
    expect(problems).toEqual(["The old account a@old is both a user and left out.", "The left out account gone@old isn't in the backup."])
  })

  it("reports a typed name given to two people", () => {
    const people = [person("Ann", [], { typedNames: ["A"] }), person("Bob", [], { typedNames: ["A"] })]
    const { problems } = resolvePeople([], new Map([["A", invoices(1)]]), people, [])
    expect(problems).toEqual(['The typed name "A" is given to two people.'])
  })

  it("accepts an unknown person on the one known document only", () => {
    const unknown = { oldEmail: "who@old", where: "invoices.uploader", document: "GP-1" }
    const problemsWith = (count: number) => resolvePeople([account("who@old", { work: invoices(count) })], new Map(), [], [], unknown).problems
    expect(problemsWith(1)).toEqual([])
    expect(problemsWith(2)).toEqual(["The old account who@old isn't named on GP-1 alone."])
  })

  it("dates a person from their oldest account, or else from the first document that names them", () => {
    const accounts = [account("a@old", { id: "62628943c57af1f3d76f8d70" }), account("b@old", { id: "72628943c57af1f3d76f8d70" })]
    const { resolved } = resolvePeople(accounts, new Map([["Bob", invoices(1)]]), [person("Ann", ["b@old", "a@old"]), person("Bob", [])], [])
    expect(resolved.map((r) => r.since?.toISOString().slice(0, 10))).toEqual(["2022-04-22", "2026-12-01"])
  })

  it("keeps the system accounts' emails for them alone", () => {
    const { problems } = resolvePeople([account("system@gundapower.com")], new Map(), [person("Ann", [], { email: "gpadminit@gundapower.com" })], ["system@gundapower.com"])
    expect(problems).toEqual([
      "The system account system@gundapower.com is an old account's.",
      "The new email gpadminit@gundapower.com is given twice.",
    ])
  })
})

describe("checkRoles", () => {
  const role = (over: Partial<Role> = {}): Role => ({ group: "Sales", description: "", managedBy: "Super Admin", permissions: [], ...over })

  it("accepts the decided people and roles", () => {
    expect(checkRoles(PEOPLE, ROLES)).toEqual([])
  })

  it("reports a team without exactly one admin", () => {
    const roles = { "Sales Admin": role({ isTeamAdmin: true }), "Finance Admin": role({ isTeamAdmin: true }) }
    expect(checkRoles([{ name: "Ann", role: "Sales Admin" }, { name: "Bob", role: "Sales Admin" }], roles)).toEqual([
      "Sales Admin must be one person, but is Ann, Bob.",
      "Finance Admin must be one person, but is nobody.",
    ])
  })

  it("reports a role that may do more than its manager, or what only the Super Admin gives", () => {
    const roles = {
      "Sales Admin": role({ permissions: ["QUOTATIONS.VIEW"] }),
      "Sales Team": role({ managedBy: "Sales Admin", permissions: ["QUOTATIONS.VIEW", "QUOTATIONS.CREATE"] }),
      Management: role({ permissions: ["SETTINGS.EDIT"] }),
    }
    expect(checkRoles([], roles)).toEqual([
      "Sales Team may do what Sales Admin, who manages it, may not: QUOTATIONS.CREATE.",
      "Management has permissions only the Super Admin gives: SETTINGS.EDIT.",
    ])
  })

  it("lets only admins change prices and create stock transfers", () => {
    const having = (key: Role["permissions"][number]) => Object.entries(ROLES).filter(([, r]) => r.permissions.includes(key)).map(([name]) => name)
    const admins = ["System Admin", "Finance Admin", "Sales Admin", "Procurement Admin", "Warehouse Admin", "Technical Admin"]
    expect(having("PRODUCTS.EDIT")).toEqual(admins)
    expect(having("STOCK_TRANSFERS.CREATE")).toEqual(admins)
  })

  it("lets Finance confirm the payment of what the Technical team makes, and neither do both", () => {
    for (const invoice of ["REPAIR_INVOICES", "WARRANTY_INVOICES"] as const) {
      for (const name of ["Technical Admin", "Technical Team"] as const) {
        expect(ROLES[name].permissions).toContain(`${invoice}.CREATE`)
        expect(ROLES[name].permissions).not.toContain(`${invoice}.CONFIRM_PAYMENT`)
      }
      for (const name of ["Finance Admin", "Finance Team"] as const) {
        expect(ROLES[name].permissions).toContain(`${invoice}.CONFIRM_PAYMENT`)
        expect(ROLES[name].permissions).not.toContain(`${invoice}.CREATE`)
      }
    }
  })
})

describe("planImport", () => {
  const VIEW = "QUOTATIONS.VIEW"
  const CREATE = "QUOTATIONS.CREATE"
  const admin: PlannedRole = { name: "Sales Admin", description: "", managedBy: "Super Admin", permissions: [VIEW, CREATE] }
  const team: PlannedRole = { name: "Sales Team", description: "", managedBy: "Sales Admin", permissions: [VIEW] }
  const ann: PlannedUser = { name: "Ann", email: "ann@gundapower.com", role: "Sales Team", isDeleted: false, createdAt: RECENT }
  const empty: Target = { systemRoles: 1, roles: [], users: [], permissions: [VIEW, CREATE, "SETTINGS.EDIT"] }
  const imported: Target = { ...empty, roles: [admin, team], users: [{ ...ann, branchCode: "01" }] }

  it("adds everything to an empty database, and nothing the second time", () => {
    expect(planImport([admin, team], [ann], empty)).toEqual({ addRoles: [admin, team], addUsers: [ann], differences: [], problems: [] })
    expect(planImport([admin, team], [ann], imported)).toEqual({ addRoles: [], addUsers: [], differences: [], problems: [] })
  })

  it("adds only what is missing", () => {
    expect(planImport([admin, team], [ann], { ...imported, users: [] })).toEqual({ addRoles: [], addUsers: [ann], differences: [], problems: [] })
  })

  it("reports what is there but different, and leaves it", () => {
    const target: Target = {
      ...imported,
      roles: [admin, { ...team, permissions: [CREATE] }],
      users: [{ ...ann, role: "Sales Admin", isDeleted: true, branchCode: "02" }],
    }
    expect(planImport([admin, team], [ann], target)).toEqual({
      addRoles: [],
      addUsers: [],
      problems: [],
      differences: [
        "Role Sales Team also has QUOTATIONS.CREATE.",
        "Role Sales Team doesn't have QUOTATIONS.VIEW.",
        "User Ann: role is Sales Admin, planned Sales Team.",
        "User Ann: branch is 02, planned 01.",
        "User Ann: status is deactivated, planned active.",
      ],
    })
  })

  it("doesn't add somebody again whose email was changed in the app", () => {
    const plan = planImport([admin, team], [ann], { ...imported, users: [{ ...ann, email: "ann.b@gundapower.com", branchCode: "01" }] })
    expect(plan.addUsers).toEqual([])
    expect(plan.differences).toEqual(["User Ann: email is ann.b@gundapower.com, planned ann@gundapower.com."])
  })

  it("refuses what the new ERP's rules forbid", () => {
    const roles = [{ ...admin, permissions: [VIEW, "SETTINGS.EDIT", "UNKNOWN.VIEW"] }, { ...team, permissions: [CREATE] }, { ...team, name: "Lost Team", managedBy: "Nobody" }]
    expect(planImport(roles, [{ ...ann, role: "Ghost" }], { ...empty, systemRoles: 2 }).problems).toEqual([
      "There must be one system role, but there are 2.",
      "The database doesn't know UNKNOWN.VIEW (Sales Admin).",
      "Sales Admin has permissions only the Super Admin gives: SETTINGS.EDIT.",
      "Sales Team may do what Sales Admin, who manages it, may not: QUOTATIONS.CREATE.",
      "Lost Team is managed by Nobody, which doesn't exist.",
      "Ann has the role Ghost, which doesn't exist.",
    ])
  })

  it("checks a new role against what its existing manager really may do", () => {
    const target: Target = { ...empty, roles: [{ ...admin, permissions: [CREATE] }] }
    expect(planImport([admin, team], [], target).problems).toEqual(["Sales Team may do what Sales Admin, who manages it, may not: QUOTATIONS.VIEW."])
  })
})
