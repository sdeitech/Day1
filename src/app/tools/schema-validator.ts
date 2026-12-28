import { JsonSchemaObject } from '../llm/llm.types';

export type ValidationResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: string[] };

/**
 * Guardrail: validates LLM-generated tool arguments against the tool's own schema
 * BEFORE the tool runs. Unknown keys are dropped, strings are trimmed.
 */
export function validateToolArgs(schema: JsonSchemaObject, args: unknown): ValidationResult {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, errors: ['Arguments must be a JSON object.'] };
  }
  const input = args as Record<string, unknown>;
  const errors: string[] = [];
  const value: Record<string, unknown> = {};

  for (const [key, prop] of Object.entries(schema.properties)) {
    let v = input[key];
    if (typeof v === 'string') v = v.trim();
    const missing = v === undefined || v === null || v === '';

    if (missing) {
      if (schema.required?.includes(key)) errors.push(`"${key}" is required.`);
      continue;
    }

    switch (prop.type) {
      case 'string': {
        if (typeof v !== 'string') {
          errors.push(`"${key}" must be a string.`);
          continue;
        }
        if (prop.maxLength !== undefined && v.length > prop.maxLength) {
          errors.push(`"${key}" must be at most ${prop.maxLength} characters.`);
        }
        if (prop.pattern && !new RegExp(prop.pattern, 'u').test(v)) {
          errors.push(`"${key}" has an invalid format${prop.description ? ` (${prop.description})` : ''}.`);
        }
        if (prop.enum && !prop.enum.includes(v)) {
          errors.push(`"${key}" must be one of: ${prop.enum.join(', ')}.`);
        }
        break;
      }
      case 'number':
      case 'integer': {
        const n = typeof v === 'string' ? Number(v) : v;
        if (typeof n !== 'number' || !Number.isFinite(n) || (prop.type === 'integer' && !Number.isInteger(n))) {
          errors.push(`"${key}" must be a${prop.type === 'integer' ? 'n integer' : ' number'}.`);
          continue;
        }
        v = n;
        break;
      }
      case 'boolean':
        if (typeof v !== 'boolean') errors.push(`"${key}" must be true or false.`);
        break;
    }
    value[key] = v;
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}
