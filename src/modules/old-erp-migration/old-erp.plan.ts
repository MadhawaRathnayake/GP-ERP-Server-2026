// The order of the migration, and where every old collection goes. The inventory fails its check when the backup holds
// a collection that isn't here, so none can be forgotten.

export const STEPS = [
  { no: 0, name: "Inventory and empty database", why: "Proves which backup was used and that nothing in it is overlooked. Main Branch, Main and Replacement warehouses, settings." },
  { no: 1, name: "Roles and users", why: "Every document names who made, approved or cancelled it." },
  { no: 2, name: "Suppliers", why: "Purchase orders and GRNs need them." },
  { no: 3, name: "Categories and products", why: "Every document line needs its product. Names and images come from Contentful. No stock yet." },
  { no: 4, name: "Customers", why: "Need their sales person (step 1). Every sales document needs its customer." },
  { no: 5, name: "Quotations", why: "Need customers, products and users. First the real ones, then those rebuilt from invoices, marked as rebuilt." },
  { no: 6, name: "Invoices", why: "Link to their quotation." },
  { no: 7, name: "Delivery notes", why: "Each belongs to one invoice." },
  { no: 8, name: "Internal requisitions, purchase orders, GRNs", why: "Each is made from the one before it." },
  { no: 9, name: "Payment receipts and credit notes", why: "Belong to invoices. A credit note also gives units back, so it comes before serial numbers." },
  { no: 10, name: "Serial numbers", why: "A unit's history is worked out from its products, GRNs, invoices and credit notes." },
  { no: 11, name: "After sales", why: "Repairs and warranty claims name a sold unit and its invoice." },
  { no: 12, name: "Stock and number counters", why: "Last, so stock can be checked against the units and open documents." },
  { no: 13, name: "Final check", why: "Counts, totals per month and customer, stock and serial numbers: old against new." },
] as const

export interface CollectionPlan {
  step: number | null // null = not moved
  tables: string
  note?: string
}

const COUNTER: CollectionPlan = { step: 12, tables: "NumberSequence", note: "Only checked: new documents use a new number format" }

export const COLLECTIONS: Record<string, CollectionPlan> = {
  users: { step: 1, tables: "Role, User" },
  suppliers: { step: 2, tables: "Supplier" },
  products: { step: 3, tables: "Category, Product, PriceMovement, CostMovement", note: "Its serial numbers move in step 10, its stock in step 12" },
  replacementproducts: { step: 3, tables: "Product", note: "Its serial numbers move in step 10, its stock (Replacement warehouse) in step 12" },
  customers: { step: 4, tables: "Customer" },
  quotations: { step: 5, tables: "SalesOrder, Quotation, QuotationItem", note: "The old database no longer holds the earlier ones: those named on invoices are rebuilt" },
  invoices: { step: 6, tables: "SalesOrder, Invoice, InvoiceItem", note: "Also the source of the missing quotations and of sold serial numbers" },
  deliverynotes: { step: 7, tables: "DeliveryNote" },
  internalrequisitions: { step: 8, tables: "InternalRequisition, InternalRequisitionItem, Approval" },
  purchaseorders: { step: 8, tables: "PurchaseOrder, PurchaseOrderItem, Approval" },
  grns: { step: 8, tables: "GoodsReceivedNote, GoodsReceivedNoteItem, GoodsReceivedNoteDelivery, GoodsReceivedNoteDeliveryItem" },
  paymentreceipts: { step: 9, tables: "**No table yet**", note: "The new ERP has no payment receipts. To decide in step 9" },
  creditnotes: { step: 9, tables: "**No table yet**", note: "The new ERP has no credit notes. To decide in step 9" },
  repairreceivednotes: { step: 11, tables: "RepairReceivedNote, RepairReceivedNoteItem" },
  repairs: { step: 11, tables: "Repair, RepairPart, RepairSerialItem, RepairJobEvent" },
  troubleshootings: { step: 11, tables: "Troubleshoot, TroubleshootEvent" },
  issuereplacements: { step: 11, tables: "**No table yet**", note: "Old replacement issues, 2025 only. To decide in step 11" },
  counters: COUNTER,
  creditnotecounters: COUNTER,
  dncounters: COUNTER,
  ircounters: COUNTER,
  prcounters: COUNTER,
  quotationcounters: COUNTER,
  troubleshootingcounters: COUNTER,
  activityLogs: { step: null, tables: "Not moved", note: "The old system's log (it keeps 6 months). Used as evidence; stays in the backup" },
  errorLogs: { step: null, tables: "Not moved", note: "Technical errors of the old system. Stays in the backup" },
  giftitems: { step: null, tables: "Not moved", note: "Never used" },
}
