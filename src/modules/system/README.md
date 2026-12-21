# system: what every screen relies on

| Module | URL | Frontend | What it is |
|---|---|---|---|
| `auth/` | `/api/v1/auth` (`/login`, `/logout`, `/me`) | `pages/Login`, `app/auth.ts` | sign in and out; who is signed in, with their permissions |
| `events/` | `/api/v1/events` | `app/liveEvents.ts` | the one live stream (server-sent events) every open screen listens to |
| `health/` | `/api/v1/health` | none | `db` and `redis` status (`ok`, `degraded`, `down`) |
| `numbers/` | none | none | `nextDocumentNumber(tx, type, branchId, { draft })`: every document's number |

No stock or money here.

- **Numbers** look like `IN26DEC01000001`: type, year, month (company timezone), the document's branch code, and a
  counter per type, branch and month. Drafts count on their own (`…-draft`). Always called inside the transaction that
  saves the document, so a rollback gives the number back. A new document type adds its two letters to `DocumentType`.
- **Events:** the database is the source of every event (a trigger's `pg_notify` on commit), so a rolled-back change is
  never announced. See "Live updates" in `AGENTS.md`.
