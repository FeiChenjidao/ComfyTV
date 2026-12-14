import { z } from 'zod'

export const WorkflowSpaceSessionSchema = z.object({
  ok: z.boolean(),
  configured: z.boolean().optional().default(false),
  authenticated: z.boolean().optional().default(false),
  username: z.string().optional().default(''),
  display_name: z.string().optional().default(''),
  email: z.string().optional().default(''),
  detected_email: z.string().optional().default(''),
  identity_provider: z.string().optional().default(''),
  server_url: z.string().optional().default(''),
  error: z.string().optional().default(''),
  error_code: z.string().optional().default(''),
})
export type WorkflowSpaceSession = z.infer<typeof WorkflowSpaceSessionSchema>
