import type { ProductSync } from "#generated/prisma/client.js"
import type { CmsProduct } from "./product-sync.rules.cms-product.js"
import type { FieldChange } from "./product-sync.rules.compare.js"
import type { Warning } from "./product-sync.rules.warnings.js"

/** What a ProductSync row's `values` hold: the product as Contentful has it, and when its entries last changed. */
export type SyncValues = CmsProduct & { cmsUpdatedAt: string }

/** A ProductSync row with its JSON columns typed. */
export type ProductSyncRow = Omit<ProductSync, "changes" | "values" | "warnings"> & { changes: FieldChange[]; values: SyncValues; warnings: Warning[] }
export const typed = (row: ProductSync) => row as unknown as ProductSyncRow
