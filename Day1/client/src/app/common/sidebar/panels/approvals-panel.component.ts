import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { ToastrService } from 'ngx-toastr';
import { AgentApiService } from '../../service/agent-api.service';
import { AgentStateService } from '../../service/agent-state.service';
import { IconComponent } from '../../icon/icon.component';
import { PendingApproval } from '../../models/server-state.interface';
import { timeAgo } from '../../utils/time.util';
import { selectApprovals, selectWatches } from '../../../state-store/agent.selectors';

/** Actions background runs prepared while you were away. Nothing runs until you approve it. */
@Component({
  selector: 'app-approvals-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './approvals-panel.component.html',
})
export class ApprovalsPanelComponent {
  private readonly api = inject(AgentApiService);
  private readonly agentState = inject(AgentStateService);
  private readonly toastr = inject(ToastrService);
  private readonly store = inject(Store);

  readonly approvals = this.store.selectSignal(selectApprovals);
  private readonly watches = this.store.selectSignal(selectWatches);
  /** Ids with a decision on its way, so buttons can't be pressed twice. */
  readonly deciding = signal<ReadonlySet<string>>(new Set());

  meta(a: PendingApproval): string {
    const w = this.watches().find((x) => x.id === a.watch_id);
    return `${timeAgo(a.created_at)}${w ? ` · from “${w.title}”` : ''}`;
  }

  decide(a: PendingApproval, approve: boolean): void {
    this.deciding.update((s) => new Set(s).add(a.id));
    const done = () => this.deciding.update((s) => { const n = new Set(s); n.delete(a.id); return n; });
    this.api.decideApproval(a.id, approve).subscribe({
      next: (r) => {
        r.ok ? this.toastr.success(r.message) : this.toastr.error(r.message);
        this.agentState.refresh();
        done();
      },
      error: done,
    });
  }
}
