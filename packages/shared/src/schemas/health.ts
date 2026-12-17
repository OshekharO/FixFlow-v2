import { z } from 'zod';

/** GET /api/v1/health */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  version: z.string(),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** GET /api/v1/ready */
export const readinessCheckSchema = z.enum(['ok', 'configured', 'not_configured', 'error']);
export type ReadinessCheck = z.infer<typeof readinessCheckSchema>;

export const readyResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  service: z.string(),
  version: z.string(),
  timestamp: z.string(),
  checks: z.object({
    database: readinessCheckSchema,
    migrationCount: z.number().int().nonnegative().nullable().optional(),
    storage: readinessCheckSchema,
  }),
});
export type ReadyResponse = z.infer<typeof readyResponseSchema>;

/** GET /api/v1 */
export const apiInfoResponseSchema = z.object({
  name: z.string(),
  version: z.string(),
  environment: z.string(),
  links: z.object({
    health: z.string(),
    ready: z.string(),
  }),
});
export type ApiInfoResponse = z.infer<typeof apiInfoResponseSchema>;
