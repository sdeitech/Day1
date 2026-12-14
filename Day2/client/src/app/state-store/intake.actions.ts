import { createActionGroup, props } from '@ngrx/store';
import { AppConfig } from '../common/models/config.interface';
import { SavedRecord } from '../common/models/intake.interface';

export const IntakeActions = createActionGroup({
  source: 'Intake',
  events: {
    'Config Loaded': props<{ config: AppConfig }>(),
    'Records Loaded': props<{ records: SavedRecord[] }>(),
    'Record Saved': props<{ record: SavedRecord }>(),
    'Record Deleted': props<{ id: string }>(),
  },
});
