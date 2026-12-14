import { createFeatureSelector, createSelector } from '@ngrx/store';
import { IntakeState } from './state.i';

export const selectIntake = createFeatureSelector<IntakeState>('intake');
export const selectConfig = createSelector(selectIntake, (s) => s.config);
export const selectUseCases = createSelector(selectConfig, (c) => c?.useCases ?? []);
export const selectRecords = createSelector(selectIntake, (s) => s.records);
export const selectRecordsLoaded = createSelector(selectIntake, (s) => s.recordsLoaded);
