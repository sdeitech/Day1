import { AppConfig } from '../common/models/config.interface';
import { SavedRecord } from '../common/models/intake.interface';

/** App-wide data loaded from the backend: form definitions and saved records. */
export interface IntakeState {
  config: AppConfig | null;
  records: SavedRecord[];
  recordsLoaded: boolean;
}

export interface AppState {
  intake: IntakeState;
}

export const initialIntakeState: IntakeState = {
  config: null,
  records: [],
  recordsLoaded: false,
};
