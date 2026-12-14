import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ToastrService } from 'ngx-toastr';
import { IconComponent } from '../../../common/icon/icon.component';
import { ExternalLinksDirective } from '../../../common/directives/external-links.directive';
import { AgentMessage, AskStep, ConfirmStep, LiveRun, ToolStep } from '../../../common/models/chat-message.interface';
import { markdownToHtml } from '../../../common/utils/markdown.util';
import { clockTime, seconds } from '../../../common/utils/time.util';
import { toolInfo } from '../../../common/utils/tool-label.util';
import { AskCardComponent } from '../ask-card/ask-card.component';
import { ConfirmCardComponent } from '../confirm-card/confirm-card.component';

/** One reply from the agent: the steps it took, any questions/approvals, and its answer. Live or saved. */
@Component({
  selector: 'app-agent-message',
  standalone: true,
  imports: [NgTemplateOutlet, IconComponent, ExternalLinksDirective, AskCardComponent, ConfirmCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './agent-message.component.html',
  styleUrl: './agent-message.component.scss',
})
export class AgentMessageComponent implements OnInit {
  private readonly toastr = inject(ToastrService);
  private readonly destroyRef = inject(DestroyRef);

  readonly message = input.required<AgentMessage | LiveRun>();
  readonly live = input(false);

  private readonly now = signal(Date.now());
  readonly toolInfo = toolInfo;
  readonly time = computed(() => clockTime(this.message().time));
  readonly tools = computed(() => this.message().steps.filter((s): s is ToolStep => s.kind === 'tool'));
  readonly cards = computed(() => this.message().steps.filter((s): s is AskStep | ConfirmStep => s.kind !== 'tool'));
  readonly html = computed(() => markdownToHtml(this.message().text));
  readonly run = computed(() => (this.live() ? (this.message() as LiveRun) : null));
  readonly took = computed(() => (this.message().ms ? seconds(this.message().ms!) : ''));

  /** Working time; paused while a card waits for you. */
  readonly elapsed = computed(() => {
    const r = this.run();
    if (!r) return '';
    if (r.resumedAt === null) return 'paused';
    return seconds(r.workedMs + this.now() - r.resumedAt);
  });

  readonly summary = computed(() => {
    const n = this.tools().length;
    return `Used ${n} step${n === 1 ? '' : 's'}`;
  });

  ngOnInit(): void {
    if (!this.live()) return;
    const timer = setInterval(() => this.now.set(Date.now()), 100);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.message().text);
    this.toastr.success('Copied to clipboard');
  }
}
