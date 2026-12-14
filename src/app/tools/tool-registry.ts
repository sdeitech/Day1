import { AgentTool } from './tool.types';
import { bookAppointmentTool, getAppointmentsTool } from './appointment.tool';
import { fetchCustomUrlDataTool } from './custom-fetch.tool';
import { getIndiaTemperatureTool } from './weather.tool';

/**
 * Central extensible registry of tools available to the frontend AI agent.
 *
 * To add a new data source or capability:
 * 1. Create a new `*.tool.ts` file exporting an `AgentTool`.
 * 2. Register it in `TOOL_REGISTRY` below.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TOOL_REGISTRY: Record<string, AgentTool<any>> = {
  [getIndiaTemperatureTool.name]: getIndiaTemperatureTool,
  [bookAppointmentTool.name]: bookAppointmentTool,
  [getAppointmentsTool.name]: getAppointmentsTool,
  [fetchCustomUrlDataTool.name]: fetchCustomUrlDataTool,
};

/**
 * Converts registered tools into Gemini `functionDeclarations` format.
 */
export function getGeminiFunctionDeclarations() {
  return Object.values(TOOL_REGISTRY).map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}
