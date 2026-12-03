import { z } from 'zod'

export const StorageCategorySchema = z.object({
  id: z.string(),
  kind: z.enum(['cache', 'orphan', 'external', 'trash']),
  files: z.number().int().nonnegative(),
  bytes: z.number().nonnegative(),
  auto_eligible: z.boolean(),
})

export const StorageScanSchema = z.object({
  scan_id: z.string(),
  scanned_at: z.number(),
  expires_at: z.number(),
  managed_files: z.number().int().nonnegative(),
  managed_bytes: z.number().nonnegative(),
  reclaimable_files: z.number().int().nonnegative(),
  reclaimable_bytes: z.number().nonnegative(),
  protected_bytes: z.number().nonnegative(),
  trash_bytes: z.number().nonnegative(),
  categories: z.array(StorageCategorySchema),
})
export type StorageScan = z.infer<typeof StorageScanSchema>
export type StorageCategory = z.infer<typeof StorageCategorySchema>

export const StorageItemSchema = z.object({
  id: z.string(),
  category: z.string(),
  root: z.string(),
  path: z.string(),
  bytes: z.number().nonnegative(),
  modified_at: z.number(),
  reason: z.string(),
})
export type StorageItem = z.infer<typeof StorageItemSchema>

export const StorageItemsSchema = z.object({
  scan_id: z.string(),
  category: z.string(),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  items: z.array(StorageItemSchema),
})

const FailureSchema = z.object({ id: z.string(), error: z.string() })
export const StorageCleanupResultSchema = z.object({
  ok: z.boolean(),
  removed: z.number().int().nonnegative(),
  freed_bytes: z.number().nonnegative(),
  failures: z.array(FailureSchema),
})
export const StorageRestoreResultSchema = z.object({
  ok: z.boolean(),
  restored: z.number().int().nonnegative(),
  failures: z.array(FailureSchema),
})
export type StorageCleanupResult = z.infer<typeof StorageCleanupResultSchema>
export type StorageRestoreResult = z.infer<typeof StorageRestoreResultSchema>
