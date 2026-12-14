import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { ToastrService } from 'ngx-toastr';
import { AgentApiService } from '../../service/agent-api.service';
import { AgentStateService } from '../../service/agent-state.service';
import { IconComponent } from '../../icon/icon.component';
import { Watch } from '../../models/server-state.interface';
import { conditionText } from '../../utils/tool-label.util';
import { timeAgo, timeUntil } from '../../utils/time.util';
import { selectWatcher, selectWatches } from '../../../state-store/agent.selectors';

/** Conditional tasks the agent is keeping an eye on. */
@Component({
  selector: 'app-watches-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './watches-panel.component.html',
})
export class WatchesPanelComponent {
  private readonly api = inject(AgentApiService);
  private readonly agentState = inject(AgentStateService);
  private readonly toastr = inject(ToastrService);
  private readonly store = inject(Store);

  readonly watches = this.store.selectSignal(selectWatches);
  readonly watcher = this.store.selectSignal(selectWatcher);
  readonly conditionText = conditionText;

  meta(w: Watch): string {
    if (w.status !== 'active') return w.fired_at ? `Fired ${timeAgo(w.fired_at)}` : `Created ${timeAgo(w.created_at)}`;
    const last = w.last_observation ? `Last: ${w.last_observation}` : 'Not checked yet';
    const next = w.last_checked_at ? ` · next check ${timeUntil(Date.parse(w.last_checked_at) + w.check_every_minutes * 60_000 - Date.now())}` : '';
    return last + next;
  }

  cancel(w: Watch): void {
    if (!confirm(`Stop watching “${w.title}”?`)) return;
    this.api.cancelWatch(w.id).subscribe(() => {
      this.toastr.success('Watch cancelled');
      this.agentState.refresh();
    });
  }
}
