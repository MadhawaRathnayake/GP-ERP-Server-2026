# Step 0: what the backup holds

27 collections, 94242 records. Every file was read to its end.

## Problems

None: every collection has a place in the plan.

## Order of the migration

| Step | What | Why here |
| --- | --- | --- |
| 0 | Inventory and empty database | Proves which backup was used and that nothing in it is overlooked. Main Branch, Main and Replacement warehouses, settings. |
| 1 | Roles and users | Every document names who made, approved or cancelled it. |
| 2 | Suppliers | Purchase orders and GRNs need them. |
| 3 | Categories and products | Every document line needs its product. Names and images come from Contentful. No stock yet. |
| 4 | Customers | Need their sales person (step 1). Every sales document needs its customer. |
| 5 | Quotations | Need customers, products and users. First the real ones, then those rebuilt from invoices, marked as rebuilt. |
| 6 | Invoices | Link to their quotation. |
| 7 | Delivery notes | Each belongs to one invoice. |
| 8 | Internal requisitions, purchase orders, GRNs | Each is made from the one before it. |
| 9 | Payment receipts and credit notes | Belong to invoices. A credit note also gives units back, so it comes before serial numbers. |
| 10 | Serial numbers | A unit's history is worked out from its products, GRNs, invoices and credit notes. |
| 11 | After sales | Repairs and warranty claims name a sold unit and its invoice. |
| 12 | Stock and number counters | Last, so stock can be checked against the units and open documents. |
| 13 | Final check | Counts, totals per month and customer, stock and serial numbers: old against new. |

## Collections

First and last are when the oldest and newest record still in the backup was made.

| Step | Old collection | Records | First | Last | New tables | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | users | 43 | 2021-05-28 | 2026-11-02 | Role, User |  |
| 2 | suppliers | 18 | 2025-09-09 | 2026-10-02 | Supplier |  |
| 3 | products | 1197 | 2022-04-18 | 2026-12-18 | Category, Product, PriceMovement, CostMovement | Its serial numbers move in step 10, its stock in step 12 |
| 3 | replacementproducts | 94 | 2025-03-18 | 2026-12-03 | Product | Its serial numbers move in step 10, its stock (Replacement warehouse) in step 12 |
| 4 | customers | 2172 | 2021-06-01 | 2026-12-21 | Customer |  |
| 5 | quotations | 10887 | 2026-02-25 | 2026-12-22 | SalesOrder, Quotation, QuotationItem | The old database no longer holds the earlier ones: those named on invoices are rebuilt |
| 6 | invoices | 29253 | 2022-04-22 | 2026-12-22 | SalesOrder, Invoice, InvoiceItem | Also the source of the missing quotations and of sold serial numbers |
| 7 | deliverynotes | 29128 | 2022-04-22 | 2026-12-22 | DeliveryNote |  |
| 8 | grns | 148 | 2025-10-09 | 2026-12-07 | GoodsReceivedNote, GoodsReceivedNoteItem, GoodsReceivedNoteDelivery, GoodsReceivedNoteDeliveryItem |  |
| 8 | internalrequisitions | 133 | 2025-09-29 | 2026-12-22 | InternalRequisition, InternalRequisitionItem, Approval |  |
| 8 | purchaseorders | 58 | 2025-09-29 | 2026-12-05 | PurchaseOrder, PurchaseOrderItem, Approval |  |
| 9 | creditnotes | 139 | 2024-08-15 | 2026-12-16 | **No table yet** | The new ERP has no credit notes. To decide in step 9 |
| 9 | paymentreceipts | 8569 | 2022-04-25 | 2026-04-03 | **No table yet** | The new ERP has no payment receipts. To decide in step 9 |
| 11 | issuereplacements | 106 | 2025-03-18 | 2025-10-13 | **No table yet** | Old replacement issues, 2025 only. To decide in step 11 |
| 11 | repairreceivednotes | 152 | 2026-02-18 | 2026-12-17 | RepairReceivedNote, RepairReceivedNoteItem |  |
| 11 | repairs | 87 | 2026-02-18 | 2026-12-17 | Repair, RepairPart, RepairSerialItem, RepairJobEvent |  |
| 11 | troubleshootings | 788 | 2025-03-17 | 2026-12-21 | Troubleshoot, TroubleshootEvent |  |
| 12 | counters | 9 | never | never | NumberSequence | Only checked: new documents use a new number format |
| 12 | creditnotecounters | 1 | never | never | NumberSequence | Only checked: new documents use a new number format |
| 12 | dncounters | 1 | never | never | NumberSequence | Only checked: new documents use a new number format |
| 12 | ircounters | 1 | never | never | NumberSequence | Only checked: new documents use a new number format |
| 12 | prcounters | 1 | never | never | NumberSequence | Only checked: new documents use a new number format |
| 12 | quotationcounters | 1 | never | never | NumberSequence | Only checked: new documents use a new number format |
| 12 | troubleshootingcounters | 1 | never | never | NumberSequence | Only checked: new documents use a new number format |
| – | activityLogs | 10860 | 2026-06-20 | 2026-12-22 | Not moved | The old system's log (it keeps 6 months). Used as evidence; stays in the backup |
| – | errorLogs | 395 | 2026-06-22 | 2026-12-22 | Not moved | Technical errors of the old system. Stays in the backup |
| – | giftitems | 0 | never | never | Not moved | Never used |

## Fingerprints (SHA-256)

They prove which backup these records were made from: the same file always gives the same fingerprint.

| File | SHA-256 |
| --- | --- |
| users.bson | `e8dc658e2ba4698ff5b7e04e268079415dd3313e88b7c59eb4468df86571d928` |
| suppliers.bson | `b8463d7e6471ba1bf4c59aa7f4125c5418e31491b716ba42f267a2c27b743e62` |
| products.bson | `2394c5e0865c86f65677c64207a7a5fc4e65b4419912be1cb7d4f256af08859b` |
| replacementproducts.bson | `32781331495a8554441b3c6bd1f0ee2cc4de1c625094c2c011310f4c1ea167bd` |
| customers.bson | `361c7452a50ca4e1c0db86f6072ea36090fd0161951f9fd96dcf06363bf16bc6` |
| quotations.bson | `7bfc2e773d4b0b0352bdcdd35408a64a431683653cc9dec1ddbac4c640f0d497` |
| invoices.bson | `d789f8c6ee3db07e5ae0ce5d4f0cd91afb56ac8607373dece6aa210dfe6c165d` |
| deliverynotes.bson | `78cb27b2752ee9de6d87f9ac419059a9af8f089f232ca8dfce8034f528051b55` |
| grns.bson | `8a53ca4a633c086f331bf6c12f8fd3a3d6cd710e1270a424fcaa15015eb80b1e` |
| internalrequisitions.bson | `3cfcab2a3f4ab8c72fbf328d90cdf65bd1ba490b5e6eb5a5d88554899e010268` |
| purchaseorders.bson | `551d3f0c341677d30cb57d6247aff024c1da780bc928caf35968cbb1c4601947` |
| creditnotes.bson | `6ef7d07519cc844264e8cd6bf5a1e0fbf767db22a7467998c563e7a04ed60b79` |
| paymentreceipts.bson | `b8a94f85923ac9dcfabe3cee23f4749cdfd87a72f02749081cc2858ea274a000` |
| issuereplacements.bson | `45454262be8e8857e36328b9bf6d75fc2e75a217bf1bfd32f67ac53637775da1` |
| repairreceivednotes.bson | `e7d1a4370064b545f5bd37d28c794954842c79ea3fce155f84b1919a6e5ef27c` |
| repairs.bson | `3434a7a83e9c90ea3f1b11e8b4c31e79f3270f175a02e910de338e6779cbb986` |
| troubleshootings.bson | `12b3658851607909648f65b3c75df458e37eada59dc8530c9858a94f86d315f6` |
| counters.bson | `46c2921fa36d463c2c460fc61e12348d3d82c8696d5945d274bdc8cf14fae493` |
| creditnotecounters.bson | `f7a18f6aab2ba4ee6773fd55d1e0c2b2082fd470cada52a8e4dfa7f1ef21cd3c` |
| dncounters.bson | `1ce7140cc30d3c9a3405636fe1a0b6a39e6ac65e9dc89f179863c4d4b57f68e4` |
| ircounters.bson | `a4a565166129a587d949ec8c9c446fc5c3c6a817118e9ac9294d84b960ae97c7` |
| prcounters.bson | `6254d8d54cf180046596b5e5e9dbe15aaf4aecc1ca538d6899ea6e30e24a3813` |
| quotationcounters.bson | `cf27e05a0f7a7ae7c8b145497537af3902f5d34a15b460f4e98f4a76e4683383` |
| troubleshootingcounters.bson | `ac8a757ce3e7c522afd5ba3c2b16d64d8f96b09a26d430c525f22f1090a1bd78` |
| activityLogs.bson | `059a61afeaba3b876cb15fc4a1b1453f6e390989931f2ee7b3c7f44aa8a1df93` |
| errorLogs.bson | `22a365c5f9f4356950a0f96410a66623b8abed92143faf27a72b4d3ea8055a0f` |
| giftitems.bson | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
