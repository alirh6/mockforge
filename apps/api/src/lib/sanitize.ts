/**
 * Phase 6 — input sanitization for candidate-facing text fields.
 *
 * Strips null bytes and control characters (except newline, carriage return,
 * and tab) that could corrupt the SSE stream or the SQLite storage. The Zod
 * schema (length limits, type checks) remains the primary validation layer;
 * this is a secondary defense against binary garbage in text payloads.
 */

export function sanitizeTranscript(raw: string): string {
  return raw
    .replace(/\0/g, '')
    .replace(/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}
