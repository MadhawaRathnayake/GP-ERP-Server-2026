import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import {
  cancelTroubleshootBody,
  confirmReplacementBody,
  createTroubleshootBody,
  emailDraft,
  listTroubleshootsQuery,
  sendEmailBody,
  setFeeBody,
  troubleshoot,
  troubleshootIdParams,
  troubleshootIdsQuery,
  troubleshootPage,
  troubleshootSummaryList,
  updateTroubleshootBody,
} from "./troubleshoots.schema.js"
import {
  cancelTroubleshoot,
  confirmReplacement,
  createTroubleshoot,
  deleteTroubleshoot,
  getEmailDraft,
  getTroubleshoot,
  listTroubleshoots,
  listTroubleshootsByIds,
  sendEmail,
  setFee,
  updateTroubleshoot,
} from "./troubleshoots.service.js"

// Each action has its own route and permission (docs/plans/after-sales.md §6).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listTroubleshootsQuery, response: { 200: troubleshootPage } },
      config: { permission: "TROUBLESHOOTS.VIEW", cache: ["Troubleshoot", "Customer", "User"] },
    },
    (req) => listTroubleshoots(req.query),
  )

  // The rows a live `troubleshoot` event names (GET /api/v1/events). Not cached: the event can arrive before the
  // Troubleshoot cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: troubleshootIdsQuery, response: { 200: troubleshootSummaryList } },
      config: { permission: "TROUBLESHOOTS.VIEW" },
    },
    (req) => listTroubleshootsByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: troubleshootIdParams, response: { 200: troubleshoot } },
      // Invoice and InvoiceItem: its warranty invoices (a draft's fee changes without touching the claim) and the faulty
      // unit's warranty end.
      config: { permission: "TROUBLESHOOTS.VIEW", cache: ["Troubleshoot", "TroubleshootEvent", "Customer", "Product", "User", "Invoice", "InvoiceItem"] },
    },
    (req) => getTroubleshoot(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createTroubleshootBody,
        response: { 201: troubleshoot },
        description:
          "Saved in progress. A GP unit needs `customerId` and `serialNumber`; a non-GP unit (`isNonGp`) the typed " +
          "`customerName` and `customerPhone` and no `oldInvoiceId`. A serial the system knows links its unit and sets the " +
          "product: it must have been sold to the customer on `oldInvoiceId` (400), and can't be on another open claim " +
          "(409 `UNIT_ALREADY_CLAIMED`).",
      },
      config: { permission: "TROUBLESHOOTS.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createTroubleshoot(req.body, actorOf(req), readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: troubleshootIdParams,
        body: updateTroubleshootBody,
        response: { 200: troubleshoot },
        description:
          "In progress or confirmed for replacement (409 `TROUBLESHOOT_STATUS` otherwise). Switching between GP and non-GP " +
          "sends the other kind's customer fields as null; the rules are as on create.",
      },
      config: { permission: "TROUBLESHOOTS.EDIT" },
    },
    (req) => updateTroubleshoot(req.params.id, req.body, actorOf(req)),
  )

  app.delete(
    "/:id",
    {
      schema: {
        params: troubleshootIdParams,
        description: "In progress only (409 `TROUBLESHOOT_STATUS` otherwise: cancel it instead). Soft delete.",
      },
      config: { permission: "TROUBLESHOOTS.DELETE" },
    },
    async (req, reply) => {
      await deleteTroubleshoot(req.params.id, actorOf(req))
      return reply.status(204).send()
    },
  )

  app.post(
    "/:id/confirm-replacement",
    {
      schema: {
        params: troubleshootIdParams,
        body: confirmReplacementBody,
        response: { 200: troubleshoot },
        description: "The manufacturer approved a replacement: inProgress → replacementConfirmed (409 `TROUBLESHOOT_STATUS` otherwise).",
      },
      config: { permission: "TROUBLESHOOTS.CONFIRM_REPLACEMENT" },
    },
    (req) => confirmReplacement(req.params.id, req.body.manufacturerReference, actorOf(req)),
  )

  app.get(
    "/:id/email",
    {
      schema: {
        params: troubleshootIdParams,
        response: { 200: emailDraft },
        description: "The replacement email as it would be sent now, for the Send Email page (from Confirm Replacement on).",
      },
      config: { permission: "TROUBLESHOOTS.SEND_EMAIL" },
    },
    (req) => getEmailDraft(req.params.id),
  )

  app.post(
    "/:id/send-email",
    {
      schema: {
        params: troubleshootIdParams,
        body: sendEmailBody,
        response: { 200: troubleshoot },
        description:
          "Sends the replacement email with the customer acceptance letter and the After Sales signature, any time from " +
          "Confirm Replacement on; a claim waiting for its invoice becomes emailSent, a later one keeps its status. Sent " +
          "once: again only with `TROUBLESHOOTS.RESEND_EMAIL` (403). 503 `EMAIL_NOT_SET_UP` without SMTP settings; " +
          "502 `EMAIL_NOT_SENT` when the mail server refuses it. Either way nothing changes.",
      },
      config: { permission: "TROUBLESHOOTS.SEND_EMAIL" },
    },
    (req) => sendEmail(req.params.id, req.body, actorOf(req), req.user.permissions),
  )

  app.put(
    "/:id/fee",
    {
      schema: {
        params: troubleshootIdParams,
        body: setFeeBody,
        response: { 200: troubleshoot },
        description: "Sets the fee the customer pays for the claim (without VAT), or removes it with null. Before it is issued or cancelled.",
      },
      config: { permission: "TROUBLESHOOTS.SET_FEE" },
    },
    (req) => setFee(req.params.id, req.body.fee, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: troubleshootIdParams,
        body: cancelTroubleshootBody,
        response: { 200: troubleshoot },
        description: "With a reason, any time before it is issued (409 `TROUBLESHOOT_STATUS` otherwise).",
      },
      config: { permission: "TROUBLESHOOTS.CANCEL" },
    },
    (req) => cancelTroubleshoot(req.params.id, req.body.reason, actorOf(req)),
  )
}

export default routes
