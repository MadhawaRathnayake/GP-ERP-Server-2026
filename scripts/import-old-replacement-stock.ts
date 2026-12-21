// `npm run import:old-replacement-stock -- <dir> [--dry-run | --apply]`
// One-off move of the old system's replacement stock into the Replacement warehouse (docs/plans/warehouses.md step 9),
// after import-old-serials.ts. <dir> holds:
//   replacementproducts.json               `bsondump` output (one document per line) of the old collection
//   contentful-replacement-products.json   the Contentful Delivery API's answer for content type replacementProduct
//                                          (`entries?content_type=replacementProduct&limit=1000`: items and includes.Asset)
//   no flag    works everything out (reading this database only), writes report-replacement-stock.csv to <dir>
//   --dry-run  also writes it inside a transaction, then rolls it back
//   --apply    the same, and commits
// It runs once: it stops if Replacement already has a movement it wrote (its remarks). Stock that reached Replacement
// another way (a stock transfer) stays, and the import adds to it.
//
// The new system knows three places for a unit: on hand in a warehouse (available, or held for an invoice or a
// transfer), on its way between two warehouses, or gone (sold and issued). Each old figure goes to the one it means
// (the owner's decision, 2026-12-05):
// - stock → on hand in Replacement, available (an `imported` stock movement per product).
// - stockTransferred → nothing: the old transfer added those units to the main product's stock, which
//   import-old-data.ts put in Main. Adding them again would count them twice.
// - stockIssued and the old Issue Replacement records → nothing: those units left the company for repairs.
// - stockInTransit → nothing: no Issue Replacement is still pending, so no unit is behind it (inverters show negative
//   leftovers, spare parts figures typed by hand). Listed in the report for a shelf count; Adjust stock corrects it.
// Nothing is committed or reserved: only an invoice or a stock transfer can hold stock, and the old data has neither.
// Old replacement price and cost are ignored (decision 11: one price and cost per product).
//
// Products:
// - Matched by SKU. A deleted product gets no stock (the owner, 2026-12-05: stock of a deleted product is dropped).
// - A SKU that only the old replacement list had (spare parts) and that holds stock is created from its Contentful
//   entry: name, category, description, manufacturer (else brand), country, first image, warranty. Price and cost 0
//   (the owner fills them in); tracked by serial number when the old list had serials. Without a Contentful entry it is
//   reported, not created.
//
// Serial units (the old serialNumbers list), for products tracked by serial number here:
// - Cleaned as import-old-serials.ts does: "MAIN<tab>ACC" is the unit MAIN with the WiFi accessory serial ACC, and
//   `complimentary` is a WiFi accessory serial too. Except on the spare parts created here (Deye boards): there
//   "CODE<tab>SERIAL" is the board's part or batch code, shared by many boards, and its own serial; the code is kept as
//   the pallet number, so scanning it still finds the boards.
// - A serial that is already a unit here (in Main, or sold) isn't added again: reported, for a shelf count.
// - At most `stock` units per product, so a warehouse never holds more units than its stock (checkStock). When the old
//   list has more, the newest are kept (decision 12a: extra imported units are left over test data), the rest reported.
// - Products counted by quantity get their quantity only; their old serials are reported.
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Prisma, TrackingType } from "#generated/prisma/client.js"
import { db } from "#core/db.js"
import { checkStock, importStock } from "#modules/warehouse/stock/stock.service.js"

const args = process.argv.slice(2)
const dir = args.find((a) => !a.startsWith("--"))
const mode = args.includes("--apply") ? "apply" : args.includes("--dry-run") ? "dry-run" : "report"
if (!dir) {
  console.error("Usage: npm run import:old-replacement-stock -- <dir> [--dry-run | --apply]")
  process.exit(1)
}

const WAREHOUSE = "Replacement"
const WIFI = "WiFi / data logger (old system)"
const REMARKS = "Imported from the old system's replacement stock"

type OldNumber = number | { $numberInt?: string; $numberDouble?: string; $numberLong?: string }
type OldSerial = { _id?: { $oid: string }; main?: string; complimentary?: string }
type OldReplacementProduct = {
  _id: { $oid: string }
  sku?: string
  deleted?: boolean
  stock?: OldNumber
  stockInTransit?: OldNumber
  stockIssued?: OldNumber
  stockTransferred?: OldNumber
  serialNumbers?: OldSerial[]
}
type ContentfulLink = { sys: { id: string } }
type ContentfulEntry = {
  fields: {
    sku?: string
    productName?: string
    category?: string
    productDescription?: string
    productManufacturer?: string
    brand?: string
    countryOfOrigin?: string
    warrantyPeriod?: string
    productImages?: ContentfulLink[]
    deleted?: boolean
  }
}
type ContentfulAnswer = { items: ContentfulEntry[]; includes?: { Asset?: { sys: { id: string }; fields: { file?: { url?: string } } }[] } }

const num = (value: OldNumber | undefined) =>
  typeof value === "object" ? Number(value.$numberInt ?? value.$numberDouble ?? value.$numberLong ?? 0) : Number(value ?? 0)
const skuKey = (sku: string) => sku.trim().toUpperCase()
const known = (v: string | undefined) => (v?.trim() && !/^n\/?a$/i.test(v.trim()) ? v.trim() : null)
const oidTime = (oid: string) => new Date(parseInt(oid.slice(0, 8), 16) * 1000)
// An ObjectId starts with its creation time, so it orders the units by when they were added.
const addedAt = (serial: OldSerial) => (serial._id?.$oid ? oidTime(serial._id.$oid) : new Date())
const csv = (rows: Record<string, unknown>[]) =>
  rows.length === 0
    ? ""
    : [Object.keys(rows[0]!), ...rows.map((r) => Object.values(r))].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n")

/** "10 Years", "18 months" → months; null when there's no number with a unit (as import-old-data.ts reads them). */
function warrantyMonths(value: string | undefined) {
  const m = value?.match(/(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|m)\b/i)
  return m ? Math.round(Number(m[1]) * (/^m/i.test(m[2]!) ? 1 : 12)) : null
}

/** "MAIN<tab>WIFI STICK - ACC" → { main: "MAIN", accessory: "ACC" }, as import-old-serials.ts cleans them. */
function clean(raw: string | undefined) {
  const parts = (raw ?? "")
    .trim()
    .split(/[\t,;]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  return { main: parts[0] ?? "", accessory: parts[1]?.replace(/^WIFI STICK\s*-\s*/i, "").trim() || null }
}

// ─── Read ───────────────────────────────────────────────────────────────────

const old = readFileSync(path.join(dir, "replacementproducts.json"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as OldReplacementProduct)
  .filter((p) => !p.deleted)
const contentful = JSON.parse(readFileSync(path.join(dir, "contentful-replacement-products.json"), "utf8")) as ContentfulAnswer
const entryBySku = new Map(contentful.items.filter((e) => e.fields.sku).map((e) => [skuKey(e.fields.sku!), e]))
const assetUrls = new Map((contentful.includes?.Asset ?? []).map((a) => [a.sys.id, a.fields.file?.url]))
const imageUrl = (link: ContentfulLink | undefined) => {
  const url = link && assetUrls.get(link.sys.id)
  return url ? (url.startsWith("//") ? `https:${url}` : url) : null
}

const [products, categories, existingUnits, existingAccessorySerials] = await Promise.all([
  db.product.findMany({ select: { id: true, sku: true, trackingType: true, isDeleted: true } }),
  db.category.findMany({ where: { isDeleted: false }, select: { id: true, name: true } }),
  db.serialItem.findMany({ where: { isDeleted: false }, select: { serialNumber: true, status: true, product: { select: { sku: true } }, warehouse: { select: { name: true } } } }),
  db.serialItemAccessory.findMany({ where: { isDeleted: false }, select: { serialNumber: true } }),
])
const productBySku = new Map(products.map((p) => [skuKey(p.sku), p]))
const categoryByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]))
const unitBySerial = new Map(existingUnits.map((u) => [u.serialNumber.toUpperCase(), u]))
const takenAccessorySerials = new Set(existingAccessorySerials.map((a) => a.serialNumber.toUpperCase()))

// ─── Work out each product ──────────────────────────────────────────────────

type NewUnit = { serial: string; pallet: string | null; wifi: string | null; addedAt: Date }
type NewProduct = Prisma.ProductUncheckedCreateInput
/** What goes into Replacement for one product: an existing one (productId) or one created first (newProduct). */
type Planned = { sku: string; productId: string | null; newProduct: NewProduct | null; quantity: number; units: NewUnit[] }
const planned: Planned[] = []
const report: Record<string, unknown>[] = []
const seenSerials = new Set<string>()

/** The product a SKU only the old replacement list had is created as, from its Contentful entry; or why it can't be. */
function productFromContentful(oldProduct: OldReplacementProduct, sku: string): NewProduct | string {
  const f = entryBySku.get(skuKey(sku))?.fields
  if (!f) return "no product with this SKU here, and none in Contentful"
  if (f.deleted) return "no product with this SKU here; deleted in Contentful"
  const title = known(f.productName)
  const categoryId = f.category ? categoryByName.get(f.category.trim().toLowerCase()) : undefined
  if (!title || !categoryId) return `no product with this SKU here; Contentful has ${!title ? "no name" : `no category "${f.category ?? ""}" here`}`
  const trackingType: TrackingType = (oldProduct.serialNumbers?.length ?? 0) > 0 ? "serial" : "quantity"
  return {
    sku,
    title: title.slice(0, 200),
    categoryId,
    description: known(f.productDescription)?.slice(0, 5000) ?? null,
    manufacturer: (known(f.productManufacturer) ?? known(f.brand))?.slice(0, 200) ?? null,
    countryOfOrigin: known(f.countryOfOrigin)?.slice(0, 100) ?? null,
    imageUrl: imageUrl(f.productImages?.[0]),
    warrantyMonths: warrantyMonths(f.warrantyPeriod) ?? 0,
    trackingType,
    createdAt: oidTime(oldProduct._id.$oid),
  }
}

for (const oldProduct of old) {
  const sku = oldProduct.sku?.trim() ?? ""
  const quantity = num(oldProduct.stock)
  const figures = {
    oldStock: quantity,
    oldInTransit: num(oldProduct.stockInTransit),
    oldIssued: num(oldProduct.stockIssued),
    oldTransferred: num(oldProduct.stockTransferred),
    oldSerials: oldProduct.serialNumbers?.length ?? 0,
  }
  const skip = (reason: string) => report.push({ sku, imported: "no", ...figures, onHandInReplacement: 0, unitsAdded: 0, issues: reason })

  if (quantity <= 0 || !Number.isInteger(quantity)) {
    skip(quantity === 0 ? "nothing in stock" : `stock ${quantity} isn't a whole number of units`)
    continue
  }
  const product = productBySku.get(skuKey(sku))
  if (product?.isDeleted) {
    skip("the product is deleted here, so its stock is dropped (restore it and use Adjust stock if the units are on the shelf)")
    continue
  }
  const newProduct = product ? null : productFromContentful(oldProduct, sku)
  if (typeof newProduct === "string") {
    skip(newProduct)
    continue
  }
  const trackingType = product?.trackingType ?? newProduct!.trackingType
  const issues: string[] = newProduct ? [`product created from Contentful (${newProduct.title}): fill in its price and cost`] : []
  if (figures.oldInTransit !== 0) issues.push(`old in transit ${figures.oldInTransit} not imported (no pending Issue Replacement): count the shelf`)

  // The unit list: one per cleaned serial, newest first, without serials that are units here already.
  const units: NewUnit[] = []
  const serials = [...(oldProduct.serialNumbers ?? [])].sort((a, b) => addedAt(b).getTime() - addedAt(a).getTime())
  for (const entry of serials) {
    const cleaned = clean(entry.main)
    const isBoard = newProduct !== null && cleaned.accessory !== null
    const main = isBoard ? cleaned.accessory! : cleaned.main
    const pallet = isBoard ? cleaned.main : null
    const accessory = isBoard ? null : cleaned.accessory
    const key = main.toUpperCase()
    if (!main || seenSerials.has(key)) continue
    seenSerials.add(key)
    const existing = unitBySerial.get(key)
    if (existing) {
      issues.push(`${main} is already a unit here (${existing.product.sku}, ${existing.status}${existing.warehouse ? ` in ${existing.warehouse.name}` : ""})`)
      continue
    }
    const wifi = [accessory, clean(entry.complimentary).main].find((s) => s && !takenAccessorySerials.has(s.toUpperCase())) ?? null
    if (wifi) takenAccessorySerials.add(wifi.toUpperCase())
    units.push({ serial: main, pallet, wifi, addedAt: addedAt(entry) })
  }

  let added = units
  if (trackingType !== "serial") {
    if (units.length > 0) issues.push(`counted by quantity here: ${units.length} old serials not added (${units.map((u) => u.serial).join(", ")})`)
    added = []
  } else {
    if (units.length > quantity) {
      added = units.slice(0, quantity)
      issues.push(`more serials than stock: the ${quantity} newest added; not added: ${units.slice(quantity).map((u) => u.serial).join(", ")}`)
    }
    if (added.length < quantity) issues.push(`${quantity - added.length} units without a serial: register them (Adjust stock → Register)`)
  }

  planned.push({ sku, productId: product?.id ?? null, newProduct, quantity, units: added })
  report.push({ sku, imported: newProduct ? "yes, new product" : "yes", ...figures, onHandInReplacement: quantity, unitsAdded: added.length, issues: issues.join("; ") })
}

writeFileSync(path.join(dir, "report-replacement-stock.csv"), csv(report))
const sum = (pick: (r: Record<string, unknown>) => unknown) => report.reduce((n, r) => n + Number(pick(r) ?? 0), 0)
console.log(`Old replacement products: ${old.length}; imported: ${planned.length} (${planned.filter((p) => p.newProduct).length} created from Contentful); not imported: ${report.length - planned.length}`)
console.log(`  on hand in ${WAREHOUSE}: ${planned.reduce((n, p) => n + p.quantity, 0)} units, ${planned.reduce((n, p) => n + p.units.length, 0)} of them with serials`)
console.log(`  stock not imported: ${report.filter((r) => r.imported === "no").reduce((n, r) => n + Number(r.oldStock), 0)} units of products skipped (see the report)`)
console.log(`  figures not imported: in transit ${sum((r) => r.oldInTransit)}, issued ${sum((r) => r.oldIssued)}, transferred ${sum((r) => r.oldTransferred)}`)
console.log(`  report: ${path.join(dir, "report-replacement-stock.csv")}`)

// ─── Write ──────────────────────────────────────────────────────────────────

class RolledBack extends Error {}

if (mode !== "report") {
  try {
    const productIds = await db.$transaction(
      async (tx) => {
        const warehouse = await tx.warehouse.findFirstOrThrow({ where: { name: WAREHOUSE, isDeleted: false }, select: { id: true } })
        const done = await tx.stockMovement.count({ where: { warehouseId: warehouse.id, kind: "imported", remarks: REMARKS } })
        if (done > 0) throw new Error(`The old replacement stock is already imported (${done} movements in ${WAREHOUSE}); this script runs once.`)

        // New products first, with their opening price and cost recorded as the product form records them.
        for (const p of planned) {
          if (!p.newProduct) continue
          p.productId = (await tx.product.create({ data: p.newProduct, select: { id: true } })).id
          await tx.priceMovement.create({ data: { productId: p.productId, previousPrice: null, price: 0, remarks: REMARKS } })
          await tx.costMovement.create({ data: { productId: p.productId, previousCost: null, cost: 0, remarks: REMARKS } })
        }
        const ids = planned.map((p) => p.productId!)

        // The quantities, through the stock module: on hand and available go up, with one movement per product.
        await importStock(
          tx,
          warehouse.id,
          planned.map((p) => ({ productId: p.productId!, quantity: p.quantity })),
          { remarks: REMARKS },
        )

        // The units, each with its registration and its WiFi accessory serial.
        const wifiAccessoryId = planned.some((p) => p.units.some((u) => u.wifi))
          ? ((await tx.accessory.findFirst({ where: { name: WIFI, isDeleted: false }, select: { id: true } })) ??
              (await tx.accessory.create({ data: { name: WIFI, description: "Imported from the old system" }, select: { id: true } }))).id
          : null
        let unitCount = 0
        for (const p of planned) {
          for (const unit of p.units) {
            const item = await tx.serialItem.create({
              data: { productId: p.productId!, serialNumber: unit.serial, palletNumber: unit.pallet, warehouseId: warehouse.id, createdAt: unit.addedAt },
              select: { id: true },
            })
            await tx.serialItemMovement.create({ data: { serialItemId: item.id, fromStatus: null, toStatus: "inStock", remarks: REMARKS, createdAt: unit.addedAt } })
            if (unit.wifi && wifiAccessoryId) {
              await tx.serialItemAccessory.create({ data: { serialItemId: item.id, accessoryId: wifiAccessoryId, serialNumber: unit.wifi, createdAt: unit.addedAt } })
            }
            unitCount++
          }
          if (wifiAccessoryId && p.units.some((u) => u.wifi)) {
            const linked = await tx.productAccessory.findFirst({ where: { productId: p.productId!, accessoryId: wifiAccessoryId, isDeleted: false } })
            if (!linked) await tx.productAccessory.create({ data: { productId: p.productId!, accessoryId: wifiAccessoryId, quantity: 1 } })
          }
        }
        console.log(`Wrote ${planned.filter((p) => p.newProduct).length} products, ${planned.length} stock movements and ${unitCount} units into ${WAREHOUSE}.`)
        if (mode === "dry-run") throw new RolledBack()
        return ids
      },
      { maxWait: 60_000, timeout: 15 * 60_000 },
    )
    console.log("Committed.")
    const problems = await checkStock(productIds)
    console.log(problems.length === 0 ? "checkStock: no problems." : `checkStock found problems:\n${problems.map((p) => `  ${p.sku}: ${p.problem}`).join("\n")}`)
  } catch (err) {
    if (!(err instanceof RolledBack)) throw err
    console.log("Dry run: everything was written and then rolled back. Run with --apply to keep it.")
  }
}
await db.$disconnect()
