import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { ChatService } from '../service/chat.service';
import { LayoutService } from '../service/layout.service';
import { IconComponent } from '../icon/icon.component';
import { selectConnected } from '../../state-store/agent.selectors';

/** Top bar: conversation title and what the agent is doing right now. */
@Component({
  selector: 'app-header',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent {
  private readonly chat = inject(ChatService);
  readonly layout = inject(LayoutService);
  private readonly connected = inject(Store).selectSignal(selectConnected);

  readonly title = computed(() => this.chat.title() || 'New conversation');

  readonly runState = computed<{ kind: '' | 'busy' | 'wait' | 'off'; label: string }>(() => {
    if (this.chat.waitingForUser()) return { kind: 'wait', label: 'Waiting for you' };
    if (this.chat.busy()) return { kind: 'busy', label: 'Working…' };
    if (!this.connected()) return { kind: 'off', label: 'Offline' };
    return { kind: '', label: 'Ready' };
  });
}
