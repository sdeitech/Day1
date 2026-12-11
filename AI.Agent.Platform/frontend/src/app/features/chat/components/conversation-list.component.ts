import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AgentSummary, ConversationSummary } from '../../../core/models';
import { ButtonComponent } from '../../../shared/components/button.component';
import { SpinnerComponent } from '../../../shared/components/spinner.component';
import { StatusBadgeComponent } from '../../../shared/components/badge.component';

@Component({
  selector: 'app-conversation-list',
  imports: [DatePipe, ButtonComponent, SpinnerComponent, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <h2>Conversations</h2>
      @if (loading()) { <app-spinner size="sm" /> }
    </div>
    @if (canStartNew()) {
      <button appButton variant="primary" [block]="true" (click)="newConversation.emit()">+ New conversation</button>
    }
    <nav aria-label="Conversation history">
      <ul role="list">
        @for (c of conversations(); track c.id) {
          <li>
            <button
              type="button"
              class="item"
              [class.active]="c.id === activeId()"
              [attr.aria-current]="c.id === activeId() ? 'true' : null"
              (click)="open.emit(c)"
            >
              <span class="line1">
                <span class="agent truncate">{{ agentName(c.agentKey) }}</span>
                <time class="time" [attr.datetime]="c.lastActivityAt">{{ c.lastActivityAt | date: 'MMM d, h:mm a' }}</time>
              </span>
              <span class="preview truncate">{{ c.preview || 'No messages yet' }}</span>
              <span class="line3"><app-status-badge [status]="c.workflowState || c.status" /></span>
            </button>
            <button
              type="button"
              class="delete"
              title="Delete conversation"
              [attr.aria-label]="'Delete conversation with ' + agentName(c.agentKey)"
              (click)="remove.emit(c)"
            >🗑</button>
          </li>
        } @empty {
          @if (!loading()) { <li class="empty muted small">No conversations yet.</li> }
        }
      </ul>
    </nav>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; padding: 16px; height: 100%; overflow: hidden; }
    .head { display: flex; justify-content: space-between; align-items: center; }
    h2 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--color-text-muted); }
    nav { overflow-y: auto; margin: 0 -8px; padding: 0 8px; flex: 1; }
    li { position: relative; }
    .delete {
      position: absolute; top: 8px; right: 6px; border: 0; background: var(--color-surface, #fff); cursor: pointer;
      font-size: 0.85rem; padding: 4px 6px; border-radius: var(--radius); opacity: 0; transition: opacity 0.15s;
    }
    li:hover .delete, .delete:focus-visible { opacity: 1; }
    .delete:hover { background: #fee2e2; }
    @media (hover: none) { .delete { opacity: 0.7; } }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .item {
      width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer;
      display: flex; flex-direction: column; gap: 3px; padding: 10px; border-radius: var(--radius);
      border: 1px solid transparent; background: transparent;
    }
    .item:hover { background: var(--color-surface-sunken); }
    .item.active { background: var(--color-primary-soft); border-color: #c7d2fe; }
    .line1 { display: flex; justify-content: space-between; gap: 8px; }
    .agent { font-weight: 600; font-size: 0.82rem; }
    .time { font-size: 0.7rem; color: var(--color-text-subtle); white-space: nowrap; }
    .preview { font-size: 0.78rem; color: var(--color-text-muted); }
    .line3 { transform: scale(0.92); transform-origin: left; }
    .empty { padding: 12px 4px; }
  `,
})
export class ConversationListComponent {
  readonly conversations = input.required<ConversationSummary[]>();
  readonly agents = input<AgentSummary[]>([]);
  readonly activeId = input<string | null>(null);
  readonly loading = input(false);
  readonly canStartNew = input(false);
  readonly open = output<ConversationSummary>();
  readonly newConversation = output<void>();
  readonly remove = output<ConversationSummary>();

  protected agentName(key: string): string {
    return this.agents().find((a) => a.key === key)?.name ?? key;
  }
}
