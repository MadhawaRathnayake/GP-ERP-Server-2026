import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod"
import { actorOf } from "#security/auth.plugin.js"
import { branch, branchIdParams, branchList, createBranchBody, listBranchesQuery, updateBranchBody } from "./branches.schema.js"
import { createBranch, deleteBranch, getBranch, listBranches, updateBranch } from "./branches.service.js"

// Reading branches needs only a session, like GET /settings: every screen shows branch names (the user's own, a
// document's), and the user forms pick from them. BRANCHES.VIEW shows the Admin → Branches card.
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/",
    {
      schema: { querystring: listBranchesQuery, response: { 200: branchList } },
      config: { cache: ["Branch"] },
    },
    (req) => listBranches(req.query),
  )

  app.get(
    "/:id",
    {
      schema: { params: branchIdParams, response: { 200: branch } },
      config: { cache: ["Branch"] },
    },
    (req) => getBranch(req.params.id),
  )

  app.post(
    "/",
    {
      schema: { body: createBranchBody, response: { 201: branch } },
      config: { permission: "BRANCHES.CREATE" },
    },
    async (req, reply) => reply.status(201).send(await createBranch(req.body, actorOf(req))),
  )

  app.patch(
    "/:id",
    {
      schema: { params: branchIdParams, body: updateBranchBody, response: { 200: branch } },
      config: { permission: "BRANCHES.EDIT" },
    },
    (req) => updateBranch(req.params.id, req.body, actorOf(req)),
  )

  app.delete(
    "/:id",
    {
      schema: { params: branchIdParams },
      config: { permission: "BRANCHES.DELETE" },
    },
    async (req, reply) => {
      await deleteBranch(req.params.id, actorOf(req))
      return reply.status(204).send()
    },
  )
}

export default routes
