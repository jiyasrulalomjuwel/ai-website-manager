import { z } from 'zod';

/** Result schema for a generic task that only produces a summary. */
export const genericResultSchema = z.object({
  summary: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type GenericResult = z.infer<typeof genericResultSchema>;

/** Result schema for the SEO audit explanation pass. */
export const seoAuditResultSchema = z.object({
  summary: z.string().min(1),
  pagesChecked: z.number().int().min(0),
  findings: z.array(
    z.object({
      url: z.string().min(1),
      category: z.string().min(1),
      severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
      title: z.string().min(1),
      description: z.string().min(1),
      evidence: z.string().optional(),
      suggestedAction: z.string().optional(),
      aiUsed: z.boolean(),
      codeChangePossible: z.boolean(),
    }),
  ),
});
export type SeoAuditResult = z.infer<typeof seoAuditResultSchema>;

/** Result schema for the product research agent. */
export const productResearchResultSchema = z.object({
  summary: z.string().min(1),
  candidates: z.array(
    z.object({
      productVariant: z.string().min(1),
      price: z.number().nonnegative().nullable(),
      currency: z.string().length(3).nullable(),
      availability: z.enum(['IN_STOCK', 'OUT_OF_STOCK', 'PREORDER', 'UNKNOWN']),
      sourceUrl: z.string().url(),
      sourceType: z.enum(['MANUFACTURER', 'OFFICIAL_DISTRIBUTOR', 'AUTHORIZED_RETAILER', 'OTHER']),
      confidence: z.number().min(0).max(1),
      notes: z.string().optional(),
    }),
  ),
});
export type ProductResearchResult = z.infer<typeof productResearchResultSchema>;

export const RESULT_SCHEMAS = {
  CUSTOM: genericResultSchema,
  SYNC: genericResultSchema,
  SEO_AUDIT: seoAuditResultSchema,
  UI_AUDIT: seoAuditResultSchema,
  ANALYTICS: genericResultSchema,
  RESEARCH: productResearchResultSchema,
  PRICE_MONITORING: productResearchResultSchema,
  CODE_CHANGE: genericResultSchema,
  QA_REVIEW: genericResultSchema,
  DEPLOYMENT: genericResultSchema,
} as const;

export function schemaForTaskType(taskType: keyof typeof RESULT_SCHEMAS): z.ZodType {
  return RESULT_SCHEMAS[taskType];
}

/** Validates the agent's structured output, returning readable issues on failure. */
export function parseAgentResult(
  taskType: keyof typeof RESULT_SCHEMAS,
  output: unknown,
): { ok: true; value: unknown } | { ok: false; issues: string[] } {
  const parsed = schemaForTaskType(taskType).safeParse(output);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    ),
  };
}
