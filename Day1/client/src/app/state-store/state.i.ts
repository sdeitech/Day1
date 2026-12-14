import { ServerState } from '../common/models/server-state.interface';

export type PanelTab = 'watches' | 'approvals' | 'memory' | 'activity';

export interface AgentState {
  /** Latest snapshot from GET /api/state; null until the first load. */
  server: ServerState | null;
  /** False while the backend can't be reached. */
  connected: boolean;
  activeTab: PanelTab;
}

export interface AppState {
  agent: AgentState;
}
