# admin: who may do what, and company settings

| Module | URL | Frontend page | What it is |
|---|---|---|---|
| `users/` | `/api/v1/users` | Admin → Users, `pages/Admin/EditUserPage.tsx` | user accounts (ids `USER00001`) |
| `roles/` | `/api/v1/roles` | Admin → Roles, `pages/Admin/EditRolePage.tsx` | roles and the permissions they grant |
| `permissions/` | `/api/v1/permissions` | the role editor | lists every permission key (keys live in `src/platform/security/permissions.ts`) |
| `branches/` | `/api/v1/branches` | Admin → Branches | where staff work; the code goes into document numbers |
| `settings/` | `/api/v1/settings` | Admin → Settings | currency, country, timezone, VAT rate |
| `dropdowns/` | `/api/v1/dropdowns` | Admin → Dropdowns | which users a form's user picker offers (sales manager, technician, …) |
| `approvals/` | `/api/v1/approvals` | Admin → Approvals | whether a screen's documents need approval |
| `countries/` | none | used by settings, customers and suppliers | the ISO country list (`countries.rules.ts`) |

No documents and no stock here. Money: only `settings` holds the VAT rate that new document lines copy.

## Facts to know

- Every user has one role; the role's permissions are the user's. The system role (Super Admin) has every permission.
- An admin manages only the roles below their own and their users (`roles.service.access.ts`), and gives only the
  permissions their own role has, never the Super-Admin-only groups (`SETTINGS`, `DROPDOWNS`, `APPROVALS`, `BRANCHES`).
- Users are soft-deleted; nobody changes their own role, branch or status (`403 OWN_ACCOUNT`).
- A dropdown is defined in `USER_DROPDOWNS` (`dropdowns.rules.ts`); a feature serves it with `dropdownUsers(code)` and
  checks a pick with `isDropdownUser(code, id)`.
- Approval screens are listed in `APPROVAL_SCREENS` (`approvals.rules.ts`; its top comment says how to add one).
  Every decision is an `Approval` row, appended and never edited.

Details: `README.md` at the repo root (Access control, Business settings, User dropdowns, Approvals).
