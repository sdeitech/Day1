import type { BackendPort } from '../services/backendTypes.js';
import { actionTools } from './actionTools.js';
import { clinicTools } from './clinicTools.js';
import { commerceTools } from './commerceTools.js';
import type { ToolRuntime } from './define.js';
import { restaurantTools } from './restaurantTools.js';

export type Tools = ReturnType<typeof createTools>;

/** Builds all tools around a backend that is already bound to the end user's token. */
export function createTools(backend: BackendPort, rt: ToolRuntime = {}) {
  return {
    ...clinicTools(backend, rt),
    ...restaurantTools(backend, rt),
    ...commerceTools(backend, rt),
    ...actionTools(backend),
  };
}

export { ToolError } from '../services/errors.js';
