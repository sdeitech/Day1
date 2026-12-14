import { createFeatureSelector, createSelector } from '@ngrx/store';
import { AgentState } from './state.i';

export const selectAgent = createFeatureSelector<AgentState>('agent');

export const selectServer = createSelector(selectAgent, (s) => s.server);
export const selectConnected = createSelector(selectAgent, (s) => s.connected);
export const selectActiveTab = createSelector(selectAgent, (s) => s.activeTab);

export const selectWatches = createSelector(selectServer, (s) => s?.watches ?? []);
export const selectActiveWatchCount = createSelector(selectWatches, (w) => w.filter((x) => x.status === 'active').length);
export const selectApprovals = createSelector(selectServer, (s) => s?.approvals ?? []);
export const selectMemory = createSelector(selectServer, (s) => s?.memory ?? []);
export const selectActivity = createSelector(selectServer, (s) => s?.activity ?? []);
export const selectWatcher = createSelector(selectServer, (s) => s?.watcher ?? null);
