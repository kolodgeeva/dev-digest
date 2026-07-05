/**
 * Brief module domain constants. Pure — no I/O, no Fastify, no Drizzle.
 */

/** Maximum characters read from a single spec/doc file. */
export const MAX_FILE_CHARS = 4_000;

/** Maximum total characters across all spec/doc files combined. */
export const MAX_TOTAL_CHARS = 12_000;

/** Maximum characters read from a linked issue body. */
export const MAX_ISSUE_CHARS = 4_000;

/** Maximum characters read from stored intent fields. */
export const MAX_INTENT_CHARS = 2_000;

/** Maximum characters read from the blast summary. */
export const MAX_BLAST_CHARS = 1_000;

/** The schemaName passed to completeStructured — must match the key in MOCK_STRUCTURED_FIXTURES. */
export const BRIEF_SCHEMA = 'RiskBrief';
