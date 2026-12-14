import { Injectable, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { IntakeApiService } from './intake-api.service';
import { IntakeActions } from '../../state-store/intake.actions';

/** Loads the form definitions and saved records into the store when the app starts. */
@Injectable({ providedIn: 'root' })
export class AppDataService {
  private readonly api = inject(IntakeApiService);
  private readonly store = inject(Store);
  /** The backend couldn't be reached at start-up. */
  readonly offline = signal(false);

  async load(): Promise<void> {
    try {
      const [config, records] = await Promise.all([this.api.config(), this.api.records()]);
      this.store.dispatch(IntakeActions.configLoaded({ config }));
      this.store.dispatch(IntakeActions.recordsLoaded({ records }));
      this.offline.set(false);
    } catch {
      this.offline.set(true);
    }
  }
}
