# Document lifecycles: statuses, cancels, approvals and stock

Decided with the owner on 2026-12-22. Every document with a status follows these rules. Each rule has its reason: change
a rule only with the owner, and then change the reason too.

## The rules

1. **A document's status changes only by an action on that document.**
   Why: people trust what a document says. If one document's action rewrote another's status, an old quotation could
   quietly reopen months later, and nobody could tell who changed it or why.

2. **Making the next document is the previous document's own last step.** A quotation's last step is "Invoice
   created", an IR's is "PO created" or "GRN created", a PO's is "GRN created". It is the name of that step, done by
   the user from that document, not a change made by the next document.
   Why: the chain reads as one story, and each document still owns its status (rule 1).

3. **Cancelling the next document never changes the previous one.** When an invoice is cancelled, its quotation stays
   "Invoice created"; to sell again the user makes a new quotation (or cancels the old one).
   Why: moving the quotation back to "Payment confirmed" would leave an unfinished-looking quotation from long ago,
   which confuses users (owner's words).

4. **"Cancel after finalized" is allowed only once the next document is cancelled.** Otherwise the server refuses with
   "<next document> has already been created. Cancel it before cancelling this <document>."
   Why: no document may point to a cancelled source while it is still alive.

5. **A mistake can be corrected; something wrong is never allowed.** Every cancel and edit checks its conditions one by
   one, on the server, inside one transaction with the rows locked, and acts only when every one is true. The function
   reads as that list of checks.
   Why: principle 1 and 2 of the ERP (AGENTS.md). The screen helps, the server decides.

6. **A document that physically moved goods is never cancelled.** An issued or delivered delivery note and a GRN with
   stock added (partially completed or completed) record something that happened in the real world. Correcting them
   is a new document: a **return** (customer return, supplier return), not yet built.
   Why: cancelling would make the system say goods didn't move when they did. A return records the correction as its
   own event, with who, when and why.

7. **Approval sits only where money or stock is at stake**, and an admin can switch each one off in Admin → Approvals:
   - Internal requisitions (local and international, one toggle): finance pays for international ones; one toggle keeps
     it simple.
   - Purchase orders: they commit money to a supplier.
   - Invoice cancellations after finalized: committed stock comes back.
   - Stock adjustments: they change stock with no document behind them.
   GRNs and delivery notes need no approval: they record what arrived or left, and are never cancelled once goods moved
   (rule 6).

8. **A document saved while its approval was off has no Approved step.** Its lifecycle shows only its other steps.
   Documents saved while approval was on keep the Approved step, even after approval is switched off.
   Why: the steps show what really happened to that document. Stored as `Approval.isAutomatic`.

9. **Any document can be edited until it is finalized.** A GRN stays editable while partially completed (warehouse,
   quantities, serial numbers), with no approval, provided the checks pass: nothing it brought in has been sold,
   committed or moved.

10. **Stock of a sale:** finalizing an invoice **commits** its stock (sold: no longer available to quotations or
    invoices). Issuing the delivery note takes it physically out (on hand and committed go down).

11. **Statuses are stored as codes and always shown as words.** The client maps each code to a label; no screen,
    PDF or export shows a code.

## Each document

`→` is the next stage. Cancel statuses are in the last column.

### Quotation
| Stage | Status | Cancel |
|---|---|---|
| 1 Created, waits for the customer | Active → Expired (automatically, 3 days after it was dated or last changed). Expired is only a mark; the quotation can still be edited and confirmed | Cancelled |
| 2 Customer accepted | Payment confirmed / Credit confirmed | Cancelled after payment / Cancelled after credit |
| 3 Finalized | Invoice created | Cancelled after finalized (only once its invoice is cancelled) |

### Invoice
| Stage | Status | Cancel |
|---|---|---|
| 1 Created | Draft | Cancelled |
| 2 Serials and item preparer added | Prepared | Cancelled after prepared |
| 3 Finalized | Finalized (delivery note created) | Cancelled after finalized: approval, and only once its delivery note (still a draft) is cancelled |

### Delivery note (made by finalizing an invoice)
| Stage | Status | Cancel |
|---|---|---|
| 1 Created | Draft | Cancelled (stock stays committed to the invoice; the invoice can get a new delivery note) |
| 2 Goods left the warehouse | Issued | none (rule 6) |
| 3 Customer received | Delivered | none (rule 6) |

### Internal requisition
| Stage | Status | Cancel |
|---|---|---|
| 1 Created | Pending (Rejected → edit → Pending) | Cancelled |
| 2 Approved (skipped when approval is off) | Approved | Cancelled after approved |
| 3 Finalized | PO created (local) / GRN created (international) | Cancelled after finalized (only once the PO / the draft GRN is cancelled) |

### Purchase order
| Stage | Status | Cancel |
|---|---|---|
| 1 Created | Pending (Rejected → edit → Pending) | Cancelled |
| 2 Approved (skipped when approval is off) | Approved | Cancelled after approved (an order never delivered) |
| 3 Finalized | GRN created | Cancelled after finalized (only once the draft GRN is cancelled) |

### Goods received note (one per order)
| Stage | Status | Cancel |
|---|---|---|
| 1 Created | Draft: quantities entered, nothing in stock | Cancelled |
| 2 Receiving | Partially completed: the user marks it; what was entered goes into stock. More can be added and marked again | none (rule 6) |
| 3 Finished | Completed / Completed (incomplete delivery, with a reason) | none (rule 6) |

- On an approved PO or international IR: **Create draft GRN** (a draft for the warehouse team) and **Finalize and
  create GRN** (the same, opened at once to fill in). Both set the PO / IR to "GRN created".
- Any quantity may arrive: each line shows ordered and received, and **Short −N** or **Excess +N**, on screen and on
  the PDF. An excess needs a reason.
- Serial numbers are optional and can be added or changed any time; a unit already sold can't be changed.
- Received goods go to the warehouse the user picks, the Replacement warehouse included.

## Not built yet (owner's to-do)

- **Return documents** (customer and supplier returns): the only way to correct goods that moved (rule 6).
- **Notifications**: tell approvers when a document waits for them (e.g. a new IR), and the warehouse team when a draft
  GRN is made. The separate buttons above exist so each action can notify the right people.
- **System documentation**: start from this file; every rule here has its reason and belongs in it.
