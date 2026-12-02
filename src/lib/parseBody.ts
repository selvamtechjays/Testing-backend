import type { ZodType } from 'zod';
import { ApiError } from './apiError.js';

/**
 * Validates an already-JSON-parsed body. Throws ApiError(400, VALIDATION) with one message per failing field.
 * `unwrap` names a wrapper object (such as `edits`) whose fields are reported by their own names, so a client
 * can show the message beside the same field it shows for the plain create form.
 */
export function parseBody<T>(schema: ZodType<T>, body: unknown, unwrap?: string): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.map(String);
    const key = (path[0] === unwrap ? path.slice(1) : path).join('.');
    if (!(key in fields)) fields[key] = issue.message;
  }
  throw new ApiError(400, 'VALIDATION', 'Validation failed', fields);
}
