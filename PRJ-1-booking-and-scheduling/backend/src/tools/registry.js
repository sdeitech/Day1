import { z } from 'zod';
import { sharedTools } from './shared.js';
import { clinicTools } from './clinic.js';
import { flowerTools } from './flowers.js';

const ALL = [...sharedTools, ...clinicTools, ...flowerTools];
const BY_NAME = new Map();
for (const t of ALL) {
  if (BY_NAME.has(t.name)) throw new Error(`duplicate tool name: ${t.name}`);
  BY_NAME.set(t.name, t);
}

function inputSchema(tool) {
  const json = z.toJSONSchema(tool.schema, { target: 'draft-7' });
  delete json.$schema;
  return json;
}

// A tool is offered to the model only in its own lane (shared tools in every lane). The gate enforces the same rule again.
export const registry = {
  get: (name) => BY_NAME.get(name),
  names: () => [...BY_NAME.keys()],
  forLane: (lane) => ALL.filter((t) => t.lane === 'shared' || t.lane === lane),
  modelSchemas: (lane) =>
    ALL.filter((t) => t.lane === 'shared' || t.lane === lane).map((t) => ({ name: t.name, description: t.description, input_schema: inputSchema(t) })),
};
