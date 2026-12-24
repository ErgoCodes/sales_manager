/** The unique index that allows one reversal per document (ADR 0006 §1). */
export const REVERSED_ONCE_CONSTRAINT = 'inventory_documents_tenant_id_reverses_document_id_unique';

/** The Postgres error itself, or the one a driver wrapper carries as `cause`. */
export function pgError(error: unknown): { code: string; constraint?: unknown } | undefined {
  for (const candidate of [error, (error as { cause?: unknown } | null)?.cause]) {
    const code = typeof candidate === 'object' && candidate !== null ? (candidate as { code?: unknown }).code : undefined;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return candidate as { code: string; constraint?: unknown };
  }
  return undefined;
}
