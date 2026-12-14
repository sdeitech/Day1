import { ChangeDetectionStrategy, Component, ElementRef, afterRender, computed, inject, signal, viewChild } from '@angular/core';
import { Store } from '@ngrx/store';
import { ChatService } from '../../common/service/chat.service';
import { LayoutService } from '../../common/service/layout.service';
import { HeaderComponent } from '../../common/header/header.component';
import { IconComponent } from '../../common/icon/icon.component';
import { AgentActions } from '../../state-store/agent.actions';
import { selectServer } from '../../state-store/agent.selectors';
import { AgentMessageComponent } from './agent-message/agent-message.component';
import { ComposerComponent } from './composer/composer.component';
import { WelcomeComponent } from './welcome/welcome.component';

/** The conversation page: messages, the live reply, notices, and the message box. */
@Component({
  selector: 'app-chat',
  standalone: true,
  imports: [HeaderComponent, IconComponent, AgentMessageComponent, ComposerComponent, WelcomeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './chat.component.html',
  styleUrl: './chat.component.scss',
})
export class ChatComponent {
  readonly chat = inject(ChatService);
  private readonly layout = inject(LayoutService);
  private readonly store = inject(Store);

  readonly server = this.store.selectSignal(selectServer);
  readonly keyName = computed(() => (this.server()?.provider === 'openai' ? 'OPENAI_API_KEY' : this.server()?.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY'));

  private readonly thread = viewChild.required<ElementRef<HTMLElement>>('thread');
  private readonly composer = viewChild.required(ComposerComponent);
  readonly showJump = signal(false);
  private stick = true;

  constructor() {
    // Follow new content while you're at the bottom; leave you alone if you scrolled up to read.
    afterRender(() => {
      if (this.stick) {
        const el = this.thread().nativeElement;
        el.scrollTop = el.scrollHeight;
      }
    });
  }

  onScroll(): void {
    const el = this.thread().nativeElement;
    this.stick = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    this.showJump.set(!this.stick);
  }

  jumpToLatest(): void {
    this.stick = true;
    const el = this.thread().nativeElement;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }

  send(text: string): void {
    this.stick = true;
    this.chat.send(text);
  }

  retry(index: number): void {
    this.stick = true;
    this.chat.retry(index);
  }

  reviewApprovals(): void {
    this.store.dispatch(AgentActions.tabSelected({ tab: 'approvals' }));
    this.layout.openSidebar();
  }

  focusComposer(): void {
    this.composer().focus();
  }
}
