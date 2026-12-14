import { createActionGroup, emptyProps, props } from '@ngrx/store';
import { ServerState } from '../common/models/server-state.interface';
import { PanelTab } from './state.i';

export const AgentActions = createActionGroup({
  source: 'Agent',
  events: {
    'State Loaded': props<{ state: ServerState }>(),
    'Connection Lost': emptyProps(),
    'Tab Selected': props<{ tab: PanelTab }>(),
  },
});
