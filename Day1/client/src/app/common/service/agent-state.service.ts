import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { Subject, catchError, filter, fromEvent, map, merge, of, switchMap, timer } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AgentActions } from '../../state-store/agent.actions';
import { AppState } from '../../state-store/state.i';
import { ServerState } from '../models/server-state.interface';
import { AgentApiService } from './agent-api.service';

/** Keeps the store's server snapshot fresh: polls while the tab is visible, and on demand after actions. */
@Injectable({ providedIn: 'root' })
export class AgentStateService {
  private readonly api = inject(AgentApiService);
  private readonly store = inject(Store<AppState>);
  private readonly destroyRef = inject(DestroyRef);
  private readonly refresh$ = new Subject<void>();
  private lastJson = '';
  private started = false;

  /** Called with each new snapshot (ChatService uses it to notice a server restart). */
  onLoaded?: (state: ServerState) => void;

  start(): void {
    if (this.started) return;
    this.started = true;
    const visible$ = fromEvent(document, 'visibilitychange').pipe(filter(() => !document.hidden));
    merge(timer(0, environment.statePollMs).pipe(filter(() => !document.hidden)), visible$, this.refresh$)
      .pipe(
        switchMap(() => this.api.getState().pipe(map((state) => ({ state })), catchError(() => of(null)))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        if (!res) {
          this.lastJson = '';
          this.store.dispatch(AgentActions.connectionLost());
          return;
        }
        const json = JSON.stringify(res.state);
        if (json === this.lastJson) return; // unchanged: no redraw, so expanded details stay open
        this.lastJson = json;
        this.store.dispatch(AgentActions.stateLoaded({ state: res.state }));
        this.onLoaded?.(res.state);
      });
  }

  refresh(): void {
    this.refresh$.next();
  }
}
