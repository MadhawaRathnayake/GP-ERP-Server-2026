import { createHash, timingSafeEqual } from "node:crypto"
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { env } from "#config/env.js"
import { UnauthorizedError } from "#http/errors.js"
import { actorOf } from "#security/auth.plugin.js"
import { findChanges } from "./product-sync.service.check.js"
import { contentfulConfigured } from "./product-sync.contentful.js"
import { ContentfulOffError, WebhookOffError } from "./product-sync.errors.js"
import { listChanges, syncSummary } from "./product-sync.service.list.js"
import { checkContentfulSoon } from "./product-sync.scheduler.js"
import { syncAllChanges, syncChange } from "./product-sync.service.sync.js"
import {
  changeIdParams,
  checkNowBody,
  checkNowResult,
  listChangesQuery,
  syncAllResult,
  syncChangePage,
  syncChangeResult,
  syncSummaryResult,
  webhookHeaders,
  webhookResult,
} from "./product-sync.schema.js"

/** Compares digests, so the time taken says nothing about how much of the secret matched. */
const sameSecret = (given: string, expected: string) =>
  timingSafeEqual(createHash("sha256").update(given).digest(), createHash("sha256").update(expected).digest())

const routes: FastifyPluginAsyncZod = async (app) => {
  // Contentful's webhook (Settings → Webhooks: method GET, this URL, custom header X-Webhook-Secret). No session: the
  // secret is the check. It only sets a check one minute later; the check reads Contentful itself, so nothing the caller
  // sends is trusted.
  app.get(
    "/webhook",
    {
      schema: { description: "Called by Contentful when a product changes: checks Contentful 1 minute after the latest call", headers: webhookHeaders, response: { 202: webhookResult } },
      config: { public: true },
    },
    async (req, reply) => {
      if (!env.CONTENTFUL_WEBHOOK_SECRET) throw new WebhookOffError()
      if (!sameSecret(req.headers["x-webhook-secret"] ?? "", env.CONTENTFUL_WEBHOOK_SECRET)) throw new UnauthorizedError("Wrong or missing X-Webhook-Secret")
      if (!contentfulConfigured()) throw new ContentfulOffError()
      return reply.status(202).send({ checkAt: checkContentfulSoon() })
    },
  )

  app.get(
    "/summary",
    { schema: { response: { 200: syncSummaryResult } }, config: { permission: "PRODUCT_SYNC.VIEW", cache: ["ProductSync"] } },
    () => syncSummary(),
  )

  app.post(
    "/check",
    {
      schema: {
        description: "Check now: waits for the check (reading every product takes some seconds). 409 SYNC_RUNNING while one runs.",
        body: checkNowBody,
        response: { 201: checkNowResult },
      },
      config: { permission: "PRODUCT_SYNC.CHECK" },
    },
    async (req, reply) => reply.status(201).send(await findChanges({ full: req.body.full })),
  )

  app.get(
    "/changes",
    {
      schema: { querystring: listChangesQuery, response: { 200: syncChangePage } },
      config: { permission: "PRODUCT_SYNC.VIEW", cache: ["ProductSync"] },
    },
    (req) => listChanges(req.query),
  )

  app.post(
    "/changes/sync-all",
    {
      schema: { description: "Sync all: every pending change no warning blocks, each on its own. Waits for all of them, so a large first sync may take a while.", response: { 200: syncAllResult } },
      config: { permission: "PRODUCT_SYNC.SYNC" },
    },
    (req) => syncAllChanges(actorOf(req)),
  )

  app.post(
    "/changes/:id/sync",
    {
      schema: {
        description:
          "Sync this change into the ERP. 409 SYNC_CHANGE_BLOCKED when a warning blocks it, 409 SYNC_CHANGE_CLOSED when it isn't pending, 409 PRODUCT_HAS_STOCK when it would delete a product holding stock, 409 CONTENTFUL_ENTRY_LINKED when another product has its Contentful entry.",
        params: changeIdParams,
        response: { 200: syncChangeResult },
      },
      config: { permission: "PRODUCT_SYNC.SYNC" },
    },
    (req) => syncChange(req.params.id, actorOf(req)),
  )
}

export default routes
