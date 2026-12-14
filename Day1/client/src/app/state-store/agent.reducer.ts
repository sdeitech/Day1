import { createReducer, on } from '@ngrx/store';
import { AgentActions } from './agent.actions';
import { AgentState, PanelTab } from './state.i';

const savedTab = (): PanelTab => {
  const t = localStorage.getItem('smart-agent.tab');
  return t === 'approvals' || t === 'memory' || t === 'activity' ? t : 'watches';
};

export const initialAgentState: AgentState = {
  server: null,
  connected: true,
  activeTab: savedTab(),
};

export const agentReducer = createReducer(
  initialAgentState,
  on(AgentActions.stateLoaded, (s, { state }) => ({ ...s, server: state, connected: true })),
  on(AgentActions.connectionLost, (s) => ({ ...s, connected: false })),
  on(AgentActions.tabSelected, (s, { tab }) => ({ ...s, activeTab: tab })),
);
