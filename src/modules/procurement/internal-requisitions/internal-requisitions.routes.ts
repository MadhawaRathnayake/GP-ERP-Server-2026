import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { readRequestKey } from "#http/requestKey.js"
import { actorOf } from "#security/auth.plugin.js"
import { rejectBody } from "#modules/admin/approvals/approvals.schema.js"
import { goodsReceivedNote } from "#modules/procurement/goods-received-notes/goods-received-notes.schema.js"
import {
  cancelInternalRequisitionBody,
  createInternalRequisitionBody,
  internalRequisition,
  internalRequisitionIdParams,
  internalRequisitionIdsQuery,
  internalRequisitionPage,
  internalRequisitionSummaryList,
  listInternalRequisitionsQuery,
  updateInternalRequisitionBody,
} from "./internal-requisitions.schema.js"
import {
  approveInternalRequisition,
  cancelInternalRequisition,
  createGoodsReceivedNoteFromRequisition,
  createInternalRequisition,
  getInternalRequisition,
  listInternalRequisitions,
  listInternalRequisitionsByIds,
  rejectInternalRequisition,
  updateInternalRequisition,
} from "./internal-requisitions.service.js"

// Each action has its own route and permission (approving and rejecting are separate grants).
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listInternalRequisitionsQuery, response: { 200: internalRequisitionPage } },
      config: { permission: "INTERNAL_REQUISITIONS.VIEW", cache: ["InternalRequisition", "Supplier", "User"] },
    },
    (req) => listInternalRequisitions(req.query),
  )

  // The rows a live `internalRequisition` event names (GET /api/v1/events), so a client keeping the whole list reloads only those.
  // Not cached: the event can arrive before the InternalRequisition cache is cleared, and a cached copy would bring the old row back.
  app.get(
    "/by-ids",
    {
      schema: { querystring: internalRequisitionIdsQuery, response: { 200: internalRequisitionSummaryList } },
      config: { permission: "INTERNAL_REQUISITIONS.VIEW" },
    },
    (req) => listInternalRequisitionsByIds(req.query.ids),
  )

  app.get(
    "/:id",
    {
      schema: { params: internalRequisitionIdParams, response: { 200: internalRequisition } },
      config: {
        permission: "INTERNAL_REQUISITIONS.VIEW",
        cache: ["InternalRequisition", "InternalRequisitionItem", "PurchaseOrder", "Supplier", "Product", "User", "Approval"],
      },
    },
    (req) => getInternalRequisition(req.params.id),
  )

  app.post(
    "/",
    {
      schema: {
        body: createInternalRequisitionBody,
        response: { 201: internalRequisition },
        description: "Saved as pending, or as approved when internal requisitions don't need approval (Admin → Approvals).",
      },
      config: { permission: "INTERNAL_REQUISITIONS.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createInternalRequisition(req.body, actorOf(req), readRequestKey(req.headers))),
  )

  app.patch(
    "/:id",
    {
      schema: {
        params: internalRequisitionIdParams,
        body: updateInternalRequisitionBody,
        response: { 200: internalRequisition },
        description:
          "Pending and rejected only (409 `INTERNAL_REQUISITION_NOT_EDITABLE`). `items` replaces every line. Sets the " +
          "status again as on create, so editing a rejected IR submits it again.",
      },
      config: { permission: "INTERNAL_REQUISITIONS.EDIT" },
    },
    (req) => updateInternalRequisition(req.params.id, req.body, actorOf(req)),
  )

  app.post(
    "/:id/approve",
    {
      schema: {
        params: internalRequisitionIdParams,
        response: { 200: internalRequisition },
        description: "Pending only (409 `INTERNAL_REQUISITION_NOT_PENDING`).",
      },
      config: { permission: "INTERNAL_REQUISITIONS.APPROVE" },
    },
    (req) => approveInternalRequisition(req.params.id, actorOf(req)),
  )

  app.post(
    "/:id/reject",
    {
      schema: {
        params: internalRequisitionIdParams,
        body: rejectBody,
        response: { 200: internalRequisition },
        description: "Pending only (409 `INTERNAL_REQUISITION_NOT_PENDING`). It can then be edited and submitted again.",
      },
      config: { permission: "INTERNAL_REQUISITIONS.REJECT" },
    },
    (req) => rejectInternalRequisition(req.params.id, req.body.reason, actorOf(req)),
  )

  app.post(
    "/:id/cancel",
    {
      schema: {
        params: internalRequisitionIdParams,
        body: cancelInternalRequisitionBody,
        response: { 200: internalRequisition },
        description:
          "Pending or rejected → cancelled, approved → cancelledAfterApproved, poCreated or grnCreated → " +
          "cancelledAfterFinalized. Never touches its PO or GRN: 409 `INTERNAL_REQUISITION_NOT_CANCELLABLE` while one is " +
          "alive (cancel it first), `INTERNAL_REQUISITION_CANCELLED` when already cancelled.",
      },
      config: { permission: "INTERNAL_REQUISITIONS.CANCEL" },
    },
    (req) => cancelInternalRequisition(req.params.id, req.body.reason, actorOf(req)),
  )

  // "Create draft GRN" and "Finalize and create GRN": the same result; the client opens the GRN for the second.
  app.post(
    "/:id/goods-received-note",
    {
      schema: {
        params: internalRequisitionIdParams,
        response: { 201: goodsReceivedNote },
        description:
          "An approved international IR with no GRN: makes its draft GRN (nothing in stock) and sets the IR to " +
          "grnCreated. 409 `INTERNAL_REQUISITION_SOURCE` for a local IR (its GRN comes from its PO), " +
          "`GOODS_RECEIVED_NOTE_SOURCE` when it isn't approved or already has a GRN.",
      },
      config: { permission: "GOODS_RECEIVED_NOTES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createGoodsReceivedNoteFromRequisition(req.params.id, actorOf(req), readRequestKey(req.headers))),
  )
}

export default routes
