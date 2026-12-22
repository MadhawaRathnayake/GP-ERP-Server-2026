# Decisions and state

What is true now: the owner's decisions, and what is still open. When something changes, change it here; don't add a
history. The records in `records/` prove what happens to the data.

## How the work runs

The owner decides, a step's agent does the work, a separate agent reviews it, and the coordinator updates this file.
Nobody imports into a database, deletes data or commits to Git without the owner's approval of that action.

## Whole migration

- It goes into the new database `GP-ERP-SYSTEM-PROD`. `ERP-DB` is the earlier one and is never written.
- One branch, with every user in it. Two warehouses: Main and Replacement.
- Users come first; the order of the other steps is in `old-erp.plan.ts`.

## Step 1: users and roles

- **Teams:** Finance, Sales, Procurement, Warehouse and Technical (formerly After Sales). Each has exactly one admin; the
  rest are its team. Beside them: Management and System Admin.
- **Admins:** Finance, Tyronne Don Paul. Sales, Sumith Gilbert. Procurement, Dilhani Perera. Warehouse, John Fernando.
  Technical, Thilina Weerasinghe.
- **System Admin:** Methindu Muhandiram and Madhawa Rathnayaka, software engineers.
- **Management:** the directors. Nirash Goonewardena is the managing director; Cao Wenhui (Tracy) and Nuwan Goonewardena are
  the others.
- **Super Admin:** a separate account linked to no person; it already exists in the new database.
- **Shared logins belong to:** Accounts-3, Nimesha Hasanthi. Accounts-5, Sandun Udara. Accounts-6, Maneesha Bambarenda.
  Warehouse, John Fernando.
- **Same person:** Damith Pushpasiri is Damith Hemantha. Premiya is Harsha Tharindu.
- **Not in the new system:** Mark Thirimawithana, Sajana Gamage.
- **Accounts are created** for people who never had one, such as the warehouse workers.
- **Prices and stock transfers:** any of the five team admins; team members can't. Management approves transfers.
- **Credit:** only the Sales admin confirms it.
- **Finalizing invoices and receiving goods:** the Warehouse team as well as its admin.
- **Service and warranty invoices:** made by the Technical team; payments confirmed by Finance.
- **Stock adjustments:** the Procurement admin may make them too.
- **Passwords:** the Super Admin sets each person's first password in the app.
- **Before the first day, the Super Admin must:** set the passwords, and fill the five dropdown lists (sales manager, item
  preparer, item verifier, item issuer, technician). Without the lists, no quotation can be made or invoice finalized.
- **State:** imported into `GP-ERP-SYSTEM-PROD` on 2026-12-22 and checked: 13 roles (one empty, for System Bot) and 40
  users, 28 active and 12 deactivated, as `USER00002` to `USER00041`. From now on, people and roles change in the app.
  Don't run the import again without reading its preview: someone whose name and email both changed, or a renamed role,
  would be added twice.
- **Open:** the Sales team can give a special price on a quotation line, and the Finance team can change a line's price on
  a draft invoice. Stopping only that needs a change in the ERP.

## For later steps

- **Invoices (6):** decide who finalized GP-19142; the old ERP says Sajana Gamage. Also,
  an uploader is not always the sales manager; don't fill `salesManagerId` from it blindly.
- **Delivery notes (7):** some old notes have one person as both verifier and issuer; a setting per warehouse decides
  whether the new ERP allows it.
- **Payment receipts, credit notes, replacement issues (9, 11):** no table in the new ERP yet.
- **Products and stock (3, 12):** the old ERP still assembles system packages; the new ERP has no module for them yet.
