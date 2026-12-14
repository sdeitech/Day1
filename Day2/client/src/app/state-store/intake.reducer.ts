import { createReducer, on } from '@ngrx/store';
import { IntakeActions } from './intake.actions';
import { initialIntakeState } from './state.i';

export const intakeReducer = createReducer(
  initialIntakeState,
  on(IntakeActions.configLoaded, (state, { config }) => ({ ...state, config })),
  on(IntakeActions.recordsLoaded, (state, { records }) => ({ ...state, records, recordsLoaded: true })),
  on(IntakeActions.recordSaved, (state, { record }) => ({
    ...state,
    records: [record, ...state.records.filter((r) => r.id !== record.id)],
  })),
  on(IntakeActions.recordDeleted, (state, { id }) => ({ ...state, records: state.records.filter((r) => r.id !== id) })),
);
