import { HttpClient } from '@angular/common/http';
import { AppointmentStorageService } from '../services/appointment-storage.service';

export interface ToolContext {
  storage: AppointmentStorageService;
  http: HttpClient;
}

export interface ToolParameterProperty {
  type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';
  description: string;
  enum?: string[];
}

export interface ToolParametersSchema {
  type: 'OBJECT';
  properties: Record<string, ToolParameterProperty>;
  required?: string[];
}

export interface AgentTool<TArgs = Record<string, unknown>> {
  name: string;
  description: string;
  parameters: ToolParametersSchema;
  /** Optional human-friendly status shown in the UI while the tool runs. */
  statusLabel?: (args: TArgs) => string;
  execute: (args: TArgs, context: ToolContext) => Promise<Record<string, unknown>>;
}
