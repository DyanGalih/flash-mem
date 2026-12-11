import { z } from 'zod';

export const VALID_AUTHORITY_LEVELS = [
  'authoritative',
  'inferred',
  'contributed',
  'legacy'
] as const;

export const ConfigSchema = z.object({
  version: z.string().default('2.0'),
  llmEnrich: z.boolean().default(false),
  llmEnrichModel: z.string().nullable().default(null),
  defaultAuthority: z.enum(VALID_AUTHORITY_LEVELS).default('inferred'),
  freshnessCheckDays: z.number().int().positive().default(90),
  retrieval: z.object({
    ftsEnabled: z.boolean().default(true),
    maxResults: z.number().int().positive().default(100),
    defaultLimit: z.number().int().positive().default(20),
    relationshipExpansionLevels: z.number().int().min(0).max(3).default(1),
    authorityBonus: z.object({
      definitive: z.number().int().default(200),
      validated: z.number().int().default(150),
      provisional: z.number().int().default(50),
      deprecated: z.number().int().default(0),
    }).default({
      definitive: 200,
      validated: 150,
      provisional: 50,
      deprecated: 0,
    }),
  }).default({
    ftsEnabled: true,
    maxResults: 100,
    defaultLimit: 20,
    relationshipExpansionLevels: 1,
    authorityBonus: {
      definitive: 200,
      validated: 150,
      provisional: 50,
      deprecated: 0,
    },
  }),
  capture: z.object({
    dedupEnabled: z.boolean().default(true),
    secretScanEnabled: z.boolean().default(true),
    extractionRules: z.array(z.string()).default([]),
  }).default({
    dedupEnabled: true,
    secretScanEnabled: true,
    extractionRules: [],
  }),
});

export type Config = z.infer<typeof ConfigSchema>;

export const DEFAULT_CONFIG: Config = ConfigSchema.parse({});