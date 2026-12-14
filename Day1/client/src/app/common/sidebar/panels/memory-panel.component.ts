import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { ToastrService } from 'ngx-toastr';
import { AgentApiService } from '../../service/agent-api.service';
import { AgentStateService } from '../../service/agent-state.service';
import { IconComponent } from '../../icon/icon.component';
import { MemoryItem } from '../../models/server-state.interface';
import { humanKey } from '../../utils/tool-label.util';
import { selectMemory } from '../../../state-store/agent.selectors';

/** What the agent remembers about you between conversations. */
@Component({
  selector: 'app-memory-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './memory-panel.component.html',
})
export class MemoryPanelComponent {
  private readonly api = inject(AgentApiService);
  private readonly agentState = inject(AgentStateService);
  private readonly toastr = inject(ToastrService);

  readonly memory = inject(Store).selectSignal(selectMemory);
  readonly humanKey = humanKey;

  forget(m: MemoryItem): void {
    this.api.forgetMemory(m.key).subscribe(() => {
      this.toastr.success('Forgotten');
      this.agentState.refresh();
    });
  }
}
