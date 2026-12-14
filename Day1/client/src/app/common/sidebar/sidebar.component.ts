import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { ChatService } from '../service/chat.service';
import { LayoutService } from '../service/layout.service';
import { ThemeService } from '../service/theme.service';
import { IconComponent } from '../icon/icon.component';
import { IconName } from '../utils/icons';
import { AgentActions } from '../../state-store/agent.actions';
import { PanelTab } from '../../state-store/state.i';
import {
  selectActiveTab,
  selectActiveWatchCount,
  selectApprovals,
  selectMemory,
  selectServer,
} from '../../state-store/agent.selectors';
import { WatchesPanelComponent } from './panels/watches-panel.component';
import { ApprovalsPanelComponent } from './panels/approvals-panel.component';
import { MemoryPanelComponent } from './panels/memory-panel.component';
import { ActivityPanelComponent } from './panels/activity-panel.component';

/** Left panel: new chat, background work (watches, approvals), memory, activity and status. */
@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [IconComponent, WatchesPanelComponent, ApprovalsPanelComponent, MemoryPanelComponent, ActivityPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
  host: { '(document:keydown.escape)': 'layout.closeSidebar()' },
})
export class SidebarComponent {
  private readonly store = inject(Store);
  private readonly chat = inject(ChatService);
  readonly layout = inject(LayoutService);
  readonly theme = inject(ThemeService);

  readonly server = this.store.selectSignal(selectServer);
  readonly activeTab = this.store.selectSignal(selectActiveTab);
  private readonly watchCount = this.store.selectSignal(selectActiveWatchCount);
  private readonly approvals = this.store.selectSignal(selectApprovals);
  private readonly memory = this.store.selectSignal(selectMemory);
  private readonly approvalCount = computed(() => this.approvals().length);
  private readonly memoryCount = computed(() => this.memory().length);
  readonly busy = this.chat.busy;

  readonly tabs = computed<{ id: PanelTab; label: string; icon: IconName; count: number; alert?: boolean }[]>(() => [
    { id: 'watches', label: 'Watches', icon: 'eye', count: this.watchCount() },
    { id: 'approvals', label: 'Approvals', icon: 'shield', count: this.approvalCount(), alert: true },
    { id: 'memory', label: 'Memory', icon: 'bookmark', count: this.memoryCount() },
    { id: 'activity', label: 'Activity', icon: 'activity', count: 0 },
  ]);

  readonly providerName = computed(() => {
    const p = this.server()?.provider;
    return p ? { gemini: 'Gemini', openai: 'OpenAI', anthropic: 'Claude' }[p] : '';
  });

  selectTab(tab: PanelTab): void {
    localStorage.setItem('smart-agent.tab', tab);
    this.store.dispatch(AgentActions.tabSelected({ tab }));
  }

  newChat(): void {
    this.chat.newChat();
    this.layout.closeSidebar();
  }
}
