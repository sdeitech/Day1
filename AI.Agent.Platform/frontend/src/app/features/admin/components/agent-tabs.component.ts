import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-agent-tabs',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav aria-label="Agent sections">
      <a [routerLink]="['/admin/agents', agentKey()]" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page">Configuration</a>
      <a [routerLink]="['/admin/agents', agentKey(), 'prompts']" routerLinkActive="active" ariaCurrentWhenActive="page">Prompts</a>
      <a [routerLink]="['/admin/agents', agentKey(), 'tools']" routerLinkActive="active" ariaCurrentWhenActive="page">Tools</a>
    </nav>
  `,
  styles: `
    nav { display: flex; gap: 4px; border-bottom: 1px solid var(--color-border); margin-bottom: 20px; overflow-x: auto; overflow-y: hidden; }
    a {
      padding: 8px 14px; color: var(--color-text-muted); font-weight: 500; border-bottom: 2px solid transparent;
      margin-bottom: -1px; text-decoration: none !important; white-space: nowrap;
    }
    a:hover { color: var(--color-text); }
    a.active { color: var(--color-primary); border-bottom-color: var(--color-primary); }
  `,
})
export class AgentTabsComponent {
  readonly agentKey = input.required<string>();
}
