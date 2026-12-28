import { JsonSchemaObject } from '../llm/llm.types';
import { validateToolArgs } from './schema-validator';

describe('validateToolArgs (tool-argument guardrail)', () => {
  const schema: JsonSchemaObject = {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 5 },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      kind: { type: 'string', enum: ['a', 'b'] },
      count: { type: 'integer' },
      flag: { type: 'boolean' },
    },
    required: ['name'],
  };

  it('accepts valid args, trims strings and drops unknown keys', () => {
    const r = validateToolArgs(schema, { name: '  Riya ', date: '2026-01-02', count: 3, evil: 'x' });
    expect(r).toEqual({ ok: true, value: { name: 'Riya', date: '2026-01-02', count: 3 } });
  });

  it('rejects non-object args', () => {
    for (const bad of [null, 'str', 42, ['a']]) {
      expect(validateToolArgs(schema, bad).ok).toBeFalse();
    }
  });

  it('reports missing required fields (incl. blank strings)', () => {
    const r = validateToolArgs(schema, { name: '   ' });
    expect(r.ok).toBeFalse();
    if (!r.ok) expect(r.errors[0]).toContain('"name" is required');
  });

  it('enforces maxLength, pattern, enum, integer and boolean types', () => {
    const r = validateToolArgs(schema, { name: 'toolongname', date: '12/12/2026', kind: 'c', count: 1.5, flag: 'yes' });
    expect(r.ok).toBeFalse();
    if (!r.ok) expect(r.errors.length).toBe(5);
  });

  it('coerces numeric strings for number fields', () => {
    const r = validateToolArgs(schema, { name: 'a', count: '7' });
    expect(r).toEqual({ ok: true, value: { name: 'a', count: 7 } });
  });
});
