import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { TopBarComponent } from '../../shared/components/top-bar.component';

interface NavItem {
  label: string;
  link: string;
  icon: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

@Component({
  selector: 'app-admin-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TopBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-top-bar section="Admin" [showMenuButton]="true" menuLabel="Toggle admin navigation" (menuToggle)="navOpen.set(!navOpen())" />
    <div class="layout">
      <aside class="nav" [class.open]="navOpen()">
        <nav aria-label="Admin">
          @for (g of groups; track g.label) {
            <div class="group">
              <h2>{{ g.label }}</h2>
              <ul role="list">
                @for (i of g.items; track i.link) {
                  <li>
                    <a [routerLink]="i.link" routerLinkActive="active" ariaCurrentWhenActive="page">
                      <span class="ic" aria-hidden="true">{{ i.icon }}</span>{{ i.label }}
                    </a>
                  </li>
                }
              </ul>
            </div>
          }
        </nav>
      </aside>
      @if (navOpen()) {
        <div class="scrim" (click)="navOpen.set(false)" aria-hidden="true"></div>
      }
      <main class="content" id="main">
        <router-outlet />
      </main>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100vh; }
    .layout { flex: 1; display: grid; grid-template-columns: var(--sidebar-width) minmax(0, 1fr); position: relative; }
    .nav {
      background: var(--color-surface); border-right: 1px solid var(--color-border);
      position: sticky; top: var(--topbar-height); height: calc(100vh - var(--topbar-height)); overflow-y: auto;
      padding: 16px 12px;
    }
    .group + .group { margin-top: 18px; }
    h2 { font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--color-text-subtle); padding: 0 10px 6px; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
    a {
      display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--radius-sm);
      color: var(--color-text-muted); font-weight: 500; text-decoration: none !important;
    }
    a:hover { background: var(--color-surface-sunken); color: var(--color-text); }
    a.active { background: var(--color-primary-soft); color: var(--color-primary); }
    .ic { width: 18px; text-align: center; }
    .content { min-width: 0; }
    .scrim { display: none; }
    @media (max-width: 900px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .nav {
        position: fixed; top: var(--topbar-height); left: 0; bottom: 0; height: auto; width: min(280px, 85vw);
        z-index: 40; transform: translateX(-100%); transition: transform 200ms ease; box-shadow: var(--shadow-lg);
      }
      .nav.open { transform: none; }
      .scrim { display: block; position: fixed; inset: var(--topbar-height) 0 0 0; z-index: 30; background: rgba(15, 23, 42, 0.35); }
    }
  `,
})
export class AdminShellComponent {
  protected readonly navOpen = signal(false);

  protected readonly groups: NavGroup[] = [
    { label: 'Overview', items: [{ label: 'Dashboard', link: '/admin/dashboard', icon: '▦' }] },
    {
      label: 'Configuration',
      items: [
        { label: 'Agents', link: '/admin/agents', icon: '◎' },
        { label: 'Knowledge base', link: '/admin/knowledge', icon: '❏' },
        { label: 'Integrations', link: '/admin/integrations', icon: '⇄' },
        { label: 'LLM providers', link: '/admin/llm-providers', icon: '✦' },
      ],
    },
    {
      label: 'Monitoring',
      items: [
        { label: 'Conversations', link: '/admin/conversations', icon: '☰' },
        { label: 'Transactions', link: '/admin/transactions', icon: '¤' },
        { label: 'Handovers', link: '/admin/handovers', icon: '☺' },
        { label: 'Usage & cost', link: '/admin/usage', icon: '▤' },
        { label: 'Audit logs', link: '/admin/audit-logs', icon: '✎' },
      ],
    },
  ];

  constructor() {
    inject(Router)
      .events.pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => this.navOpen.set(false));
  }
}
