# How a document's amounts are calculated: decisions

The permanent record of how quotations and invoices work out their subtotal, discount, VAT and total. Every rule here
was decided by the owner. The code that follows them is `src/platform/money/documentAmounts.ts` (server) and its
identical copy `src/pages/MoneyDocuments/documentAmounts.ts` (client); its header points here.

**Changing a rule:** only the owner decides. A change gets a new dated entry in the change log below, never an edit
that hides the old rule, and a new calculation version (rule A6), so documents saved under the old rule can still be
recalculated exactly.

## The rules (calculation version 2)

**A1. VAT is worked out per product line.** Each line has its own VAT rate; the document's VAT comes from its lines.

**A2. Which VAT rate a line uses is a company setting** (Admin → Company settings, Super Admin only):

- *Flat rate:* every line uses the company's VAT rate (`Setting.vatRate`).
- *Each product's own rate:* a line uses its product's VAT rate when the product has one, else the company's rate.
  0% is a real rate (the product is exempt); "no rate" means "use the company's".

Salespeople never choose the method or a rate on a quotation or invoice. The rate is decided when the line is saved and
kept on the line (`taxRate`), so a later change to the setting or the product never changes a saved document.

**A3. Discounts are per product line only, and always come off before VAT.** No discount on the whole bill.

- Percentage: the line's subtotal × the percentage ÷ 100, rounded half up to the cent.
- Fixed: the amount, once for the whole line (not per unit): 1,000 off stays 1,000 for any quantity.
- A discount can't be more than the line's subtotal.

**A4. VAT is exact until the very end.** Each line's VAT is never rounded on its own. The document's VAT is the exact
sum of every line's (taxable amount × rate ÷ 100), rounded once, half up, to the cent. With one rate on every line
this is identical to working out VAT on the whole bill.

**A5. Every figure adds up.** Each line still shows its VAT to the cent, and the lines' VAT adds up exactly to the
document's VAT: each line's exact VAT is rounded down, then the cents left over go one each to the lines with the
largest remainder (ties: the earlier line). The document's totals are the sums of its lines.

**A6. Every document records how it was calculated:** the VAT method (`flat` or `perProduct`) and the calculation
version. Each line records the rate it used. Version 1 is the method before these rules (every line's VAT rounded on
its own, then added up); every document saved before version 2 is version 1.

**A7. The server's numbers are the saved ones.** The client runs the same calculation, in whole cents with `BigInt`,
only to preview it. A shared list of worked examples, run by both repos, proves the two give the same result to the
cent.

**A8. Money is whole cents.** Amounts are integers of cents (1,250.50 → 125050), rates hundredths of a percent
(18% → 1800), quantities whole units. Rounding is always half up. Nothing is ever a floating-point number.

## The calculation, step by step

```
For each line:
  subtotal   = quantity × unit price                (the special price when one was given)
  discount   = percentage: subtotal × % ÷ 100, half up  |  fixed: the amount  |  none: 0
  taxable    = subtotal − discount
  exact VAT  = taxable × rate ÷ 100                 (not rounded)

For the document:
  subtotal   = Σ line subtotals
  discount   = Σ line discounts
  taxable    = Σ line taxables
  VAT        = Σ exact VATs, rounded half up to the cent
  each line's VAT = its exact VAT rounded down, plus one cent each for the largest remainders, until they add up to VAT
  line total = taxable + its VAT
  grand total = taxable + VAT                       (= Σ line totals)
```

Example: three lines of 0.10 taxable at 18% (exact VAT 0.018 each). Version 1 rounded each to 0.02, so VAT 0.06.
Version 2: exact sum 0.054 → VAT 0.05; each line rounded down is 0.01 (remainder 0.008 each, together 0.03), so the
two cents left over go to the first two lines: 0.02, 0.02, 0.01.

## Not covered yet

Quotations and sales invoices (from a quotation or direct) use version 2 from 2026-12-11; documents saved earlier keep
version 1 and their saved figures. Purchase orders (a supplier's VAT), repair invoices and warranty invoices still use
version 1 (`quotations.amounts.ts`), and their forms preview with the client's `lineAmounts`. Each moves to these rules
only with the owner's approval, recorded here when it happens.

## Change log

| Date | Change |
|---|---|
| 2026-12-11 | Rules A1 to A8 agreed (calculation version 2). Before this, every line's VAT was rounded on its own (version 1). |
