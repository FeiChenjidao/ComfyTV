import { z } from 'zod'

export const NativeWorkflowGitFileSchema = z.object({
  path: z.string(),
  dirty: z.boolean(),
  remote_diff: z.boolean(),
  can_update: z.boolean(),
  can_commit: z.boolean(),
  untracked: z.boolean().optional().default(false),
  /** new | modified | outdated | diverged | synced */
  state: z.string().optional(),
  /** template = on remote; local = local-only */
  kind: z.enum(['template', 'local']).optional(),
})

export const NativeWorkflowGitStatusSchema = z.object({
  ok: z.boolean(),
  source: z.literal('registry').optional(),
  registry_available: z.boolean().optional(),
  is_repo: z.boolean(),
  root: z.string(),
  branch: z.string(),
  remote: z.string(),
  ahead: z.number(),
  behind: z.number(),
  dirty: z.boolean(),
  changes: z.array(z.string()),
  files: z.array(NativeWorkflowGitFileSchema).default([]),
  /** Workflow JSON paths present on remote tip (templates) */
  remote_workflows: z.array(z.string()).optional(),
  has_git: z.boolean(),
  token_configured: z.boolean().optional(),
  error: z.string(),
  error_code: z.string().optional(),
  fetch_error: z.string().optional(),
  default_remote: z.string().optional(),
  user_id: z.string().optional(),
  setup: z.boolean().optional(),
  pulled: z.boolean().optional(),
  pushed: z.boolean().optional(),
  path: z.string().optional(),
  paths: z.array(z.string()).optional(),
  duplicates: z.array(z.string()).optional(),
  assets_packed: z.number().optional(),
  assets_restored: z.number().optional(),
  assets_skipped: z.number().optional(),
  assets_warnings: z.array(z.string()).optional(),
  /** Untracked locals renamed to *.local-backup so pull can proceed */
  local_backups: z.array(z.string()).optional(),
  templates_overwritten: z.array(z.string()).optional(),
})
export type NativeWorkflowGitStatus = z.infer<typeof NativeWorkflowGitStatusSchema>
export type NativeWorkflowGitFile = z.infer<typeof NativeWorkflowGitFileSchema>

export const NativeWorkflowGitTokenSchema = z.object({
  ok: z.boolean(),
  configured: z.boolean(),
  hint: z.string().optional().default(''),
  remote: z.string().optional().default(''),
  root: z.string().optional().default(''),
  user_id: z.string().optional(),
  error: z.string().optional().default(''),
  saved: z.boolean().optional(),
})
export type NativeWorkflowGitToken = z.infer<typeof NativeWorkflowGitTokenSchema>

export const GitExecutableResultSchema = z.object({
  ok: z.boolean(),
  path: z.string(),
  version: z.string(),
  user_path_added: z.boolean(),
  error: z.string(),
  warning: z.string().optional(),
})
export type GitExecutableResult = z.infer<typeof GitExecutableResultSchema>
