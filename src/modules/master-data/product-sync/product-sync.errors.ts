import { AppError } from "#http/errors.js"

export class SyncRunningError extends AppError {
  constructor() {
    super(409, "SYNC_RUNNING", "Contentful is being checked for product changes already. Try again when it has finished.")
  }
}

export class SyncChangeClosedError extends AppError {
  constructor(id: number, status: string) {
    super(409, "SYNC_CHANGE_CLOSED", `Change ${id} is ${status}, not pending: reload the list.`)
  }
}

export class SyncChangeBlockedError extends AppError {
  constructor(id: number, messages: string[]) {
    super(409, "SYNC_CHANGE_BLOCKED", `Change ${id} can't be synced: ${messages.join(" ")}`)
  }
}

export class SkuExistsError extends AppError {
  constructor(sku: string) {
    super(409, "SKU_EXISTS", `A product with the SKU ${sku} exists already. The next check compares it with Contentful.`)
  }
}

export class EntryLinkedError extends AppError {
  constructor(sku: string, linkedSku: string) {
    super(409, "CONTENTFUL_ENTRY_LINKED", `The Contentful entry of ${sku} belongs to the product ${linkedSku} already. Check in Contentful which product the entry is, then check again.`)
  }
}

export class WebhookOffError extends AppError {
  constructor() {
    super(503, "WEBHOOK_OFF", "The product sync webhook is off on this server (CONTENTFUL_WEBHOOK_SECRET isn't set)")
  }
}

export class ContentfulOffError extends AppError {
  constructor() {
    super(503, "CONTENTFUL_OFF", "Contentful isn't set up on this server (CONTENTFUL_PRODUCTS_SPACE_ID and CONTENTFUL_PRODUCTS_ACCESS_TOKEN)")
  }
}

/** An error's message, cut to fit `ProductSync.error`. */
export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 2000)

export class ContentfulRefusedError extends AppError {
  constructor(status: number, contentfulMessage: string) {
    super(502, "CONTENTFUL_REFUSED", `Contentful refused the request (${status}): ${contentfulMessage} Check the CONTENTFUL_* settings in the server's .env.`)
  }
}
