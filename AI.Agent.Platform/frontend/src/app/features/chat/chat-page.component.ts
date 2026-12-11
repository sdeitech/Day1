import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AgentSummary, ConversationSummary } from '../../core/models';
import { DemoBadgeComponent, StatusBadgeComponent } from '../../shared/components/badge.component';
import { ButtonComponent } from '../../shared/components/button.component';
import { EmptyStateComponent } from '../../shared/components/empty-state.component';
import { LoadingComponent } from '../../shared/components/spinner.component';
import { TopBarComponent } from '../../shared/components/top-bar.component';
import { BlockAction } from './blocks/block-action';
import { ChatStore } from './chat.store';
import { AgentPickerComponent } from './components/agent-picker.component';
import { ChatComposerComponent } from './components/chat-composer.component';
import { ConversationListComponent } from './components/conversation-list.component';
import { MessageBubbleComponent } from './components/message-bubble.component';

@Component({
  selector: 'app-chat-page',
  imports: [
    TopBarComponent,
    ButtonComponent,
    DemoBadgeComponent,
    StatusBadgeComponent,
    EmptyStateComponent,
    LoadingComponent,
    AgentPickerComponent,
    ConversationListComponent,
    MessageBubbleComponent,
    ChatComposerComponent,
  ],
  providers: [ChatStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-top-bar section="Assistant" [showMenuButton]="true" menuLabel="Toggle conversation history" (menuToggle)="sidebarOpen.set(!sidebarOpen())" />
    @if (store.isDemo()) {
      <div class="demo-banner" role="note">
        <span aria-hidden="true">⚠</span> DEMO – synthetic data, no real bookings
      </div>
    }
    <div class="layout">
      <aside class="sidebar" [class.open]="sidebarOpen()" aria-label="Conversation history">
        <app-conversation-list
          [conversations]="store.conversations()"
          [agents]="store.agents()"
          [activeId]="store.conversationId()"
          [loading]="store.conversationsLoading()"
          [canStartNew]="!!store.agentKey()"
          (open)="openConversation($event)"
          (newConversation)="newConversation()"
          (remove)="store.deleteConversation($event)"
        />
        <div class="side-footer">
          <button appButton variant="ghost" size="sm" [block]="true" (click)="goToAgents()">← All assistants</button>
        </div>
      </aside>
      @if (sidebarOpen()) {
        <div class="scrim" (click)="sidebarOpen.set(false)" aria-hidden="true"></div>
      }

      <main class="main" id="main">
        @if (!store.agentKey()) {
          <div class="scroll">
            <app-agent-picker
              [agents]="store.agents()"
              [loading]="store.agentsLoading()"
              [error]="store.agentsError()"
              (select)="selectAgent($event)"
              (retry)="store.loadAgents()"
            />
          </div>
        } @else {
          <header class="chat-head">
            <div class="who">
              <span class="avatar" aria-hidden="true">{{ (store.agent()?.name ?? store.agentKey() ?? '?').charAt(0) }}</span>
              <div class="grow">
                <h1 class="truncate">{{ store.agent()?.name ?? store.agentKey() }}</h1>
                <p class="muted small truncate">{{ store.agent()?.description }}</p>
              </div>
            </div>
            <div class="row">
              @if (store.workflowState(); as ws) { <span class="hide-sm"><app-status-badge [status]="ws" /></span> }
              @if (store.isDemo()) { <app-demo-badge /> }
              <span class="conn" [attr.data-state]="store.hubState()" [attr.title]="connectionTitle()" aria-hidden="true"></span>
            </div>
          </header>

          <div class="scroll" #scroller (scroll)="onScroll()">
            <div class="thread" role="list" aria-live="polite" aria-relevant="additions text" [attr.aria-busy]="store.busy()">
              @if (store.loadingConversation()) {
                <app-loading text="Loading conversation…" />
              } @else if (store.conversationError()) {
                <app-empty-state title="Something went wrong" [message]="store.conversationError()" icon="!">
                  <button appButton variant="primary" (click)="newConversation()">Start a new conversation</button>
                </app-empty-state>
              } @else {
                @for (m of store.messages(); track m.localId) {
                  <app-message-bubble
                    [message]="m"
                    [busy]="store.busy()"
                    [decisions]="store.decisions()"
                    (action)="onBlockAction($event)"
                    (feedback)="store.feedback(m, $event)"
                    (retry)="store.retry(m)"
                  />
                } @empty {
                  <app-empty-state title="Say hello 👋" message="Ask a question to get started." />
                }
                @if (store.statusText(); as status) {
                  <p class="status" role="status"><span class="pulse" aria-hidden="true"></span>{{ status }}</p>
                }
              }
            </div>
          </div>

          <footer class="composer-wrap">
            <app-chat-composer
              [disabled]="store.busy() || store.loadingConversation() || !store.conversationId()"
              [placeholder]="'Message ' + (store.agent()?.name ?? 'the assistant') + '…'"
              (send)="store.send($event)"
            />
          </footer>
        }
      </main>
    </div>
  `,
  styleUrl: './chat-page.component.scss',
})
export class ChatPageComponent {
  protected readonly store = inject(ChatStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly sidebarOpen = signal(false);
  private stickToBottom = true;

  constructor() {
    void this.store.loadAgents();
    void this.store.loadConversations();

    this.route.paramMap.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((params) => {
      this.sidebarOpen.set(false);
      this.stickToBottom = true;
      void this.store.onRoute(params.get('agentKey'), params.get('conversationId'));
    });

    // Auto-scroll on new messages / streamed text / status updates.
    effect(() => {
      this.store.messages();
      this.store.statusText();
      const el = this.scroller()?.nativeElement;
      if (el && this.stickToBottom) {
        requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
      }
    });
  }

  protected onScroll(): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    this.stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  protected selectAgent(agent: AgentSummary): void {
    void this.router.navigate(['/chat', agent.key]);
  }

  protected goToAgents(): void {
    void this.router.navigate(['/chat']);
  }

  protected openConversation(c: ConversationSummary): void {
    void this.router.navigate(['/chat', c.agentKey, c.id]);
  }

  protected newConversation(): void {
    const key = this.store.agentKey();
    if (!key) return;
    this.sidebarOpen.set(false);
    this.stickToBottom = true;
    void this.store.startNew(key);
  }

  protected onBlockAction(action: BlockAction): void {
    this.stickToBottom = true;
    if (action.kind === 'send') {
      void this.store.send(action.text);
    } else {
      void this.store.decide(action.confirmationId, action.decision);
    }
  }

  protected connectionTitle(): string {
    switch (this.store.hubState()) {
      case 'connected':
        return 'Real-time connection active';
      case 'connecting':
        return 'Connecting…';
      case 'unavailable':
        return 'Real-time unavailable – using standard requests';
      default:
        return 'Standard requests';
    }
  }
}
