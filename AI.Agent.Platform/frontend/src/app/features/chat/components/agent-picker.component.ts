import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { AgentSummary } from '../../../core/models';
import { DemoBadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state.component';
import { LoadingComponent } from '../../../shared/components/spinner.component';

@Component({
  selector: 'app-agent-picker',
  imports: [DemoBadgeComponent, ButtonComponent, EmptyStateComponent, LoadingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="intro">
      <h1>How can we help today?</h1>
      <p class="muted">Choose an assistant to start a conversation.</p>
    </header>
    @if (loading()) {
      <app-loading text="Loading assistants…" />
    } @else if (error()) {
      <app-empty-state title="Assistants unavailable" [message]="error()" icon="!">
        <button appButton variant="primary" (click)="retry.emit()">Try again</button>
      </app-empty-state>
    } @else {
      <ul class="grid" role="list">
        @for (a of agents(); track a.key) {
          <li>
            <button type="button" class="agent" (click)="select.emit(a)" [attr.aria-label]="'Start a conversation with ' + a.name">
              <div class="top">
                <span class="icon" aria-hidden="true">{{ a.name.charAt(0) }}</span>
                @if (a.isDemo) { <app-demo-badge /> }
              </div>
              <h2>{{ a.name }}</h2>
              <p>{{ a.description }}</p>
              <span class="cta">Start chat <span aria-hidden="true">→</span></span>
            </button>
          </li>
        } @empty {
          <li class="full"><app-empty-state title="No assistants available" message="No agents are enabled for your tenant yet." /></li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: block; padding: 32px 24px; max-width: 1000px; margin: 0 auto; width: 100%; }
    .intro { text-align: center; margin-bottom: 28px; }
    .intro h1 { font-size: 1.6rem; margin-bottom: 6px; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
    .full { grid-column: 1 / -1; }
    .agent {
      width: 100%; height: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer;
      display: flex; flex-direction: column; gap: 8px; padding: 20px;
      background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-lg);
      box-shadow: var(--shadow-sm); transition: box-shadow var(--transition), border-color var(--transition), transform var(--transition);
    }
    .agent:hover { border-color: var(--color-primary); box-shadow: var(--shadow); transform: translateY(-2px); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; }
    .icon {
      width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center;
      background: linear-gradient(135deg, #e0e7ff, #fae8ff); color: var(--color-primary); font-weight: 800; font-size: 1.2rem;
    }
    h2 { font-size: 1.05rem; }
    p { color: var(--color-text-muted); font-size: 0.85rem; flex: 1; }
    .cta { color: var(--color-primary); font-weight: 600; font-size: 0.85rem; }
  `,
})
export class AgentPickerComponent {
  readonly agents = input.required<AgentSummary[]>();
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly select = output<AgentSummary>();
  readonly retry = output<void>();
}
