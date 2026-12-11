import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AgentTool } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { statusTone } from '../../../core/utils/format';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { SpinnerComponent } from '../../../shared/components/spinner.component';
import { ToastService } from '../../../shared/services/toast.service';
import { AgentTabsComponent } from '../components/agent-tabs.component';

const ROLES = ['Customer', 'Staff', 'Admin'] as const;

@Component({
  selector: 'app-agent-tools',
  imports: [PageHeaderComponent, AgentTabsComponent, DataTableComponent, CellDefDirective, BadgeComponent, SpinnerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Tools" [subtitle]="'Functions the ' + key() + ' agent may call.'"
        [breadcrumbs]="[{ label: 'Agents', link: '/admin/agents' }, { label: key(), link: ['/admin/agents', key()] }, { label: 'Tools' }]" />
      <app-agent-tabs [agentKey]="key()" />

      <app-data-table [columns]="columns" [rows]="tools()" [loading]="loading()" caption="Agent tools" emptyTitle="No tools registered">
        <ng-template appCell="name" let-row>
          <div class="mono name">{{ row.name }}</div>
          <div class="muted small">{{ row.description }}</div>
          <div class="row wrap flags">
            @if (row.requiresIdentity) { <app-badge tone="info">Requires identity</app-badge> }
            @if (row.requiresConfirmation) { <app-badge tone="warning">Requires confirmation</app-badge> }
          </div>
        </ng-template>
        <ng-template appCell="risk" let-row>
          <app-badge [tone]="riskTone(row.risk)">{{ row.risk }}</app-badge>
        </ng-template>
        <ng-template appCell="enabled" let-row>
          <label class="switch">
            <input type="checkbox" role="switch" [checked]="row.enabled" [disabled]="saving() === row.name"
              (change)="toggleEnabled(row, $event)" [attr.aria-label]="'Enable ' + row.name" />
            <span class="track" aria-hidden="true"></span>
          </label>
        </ng-template>
        <ng-template appCell="allowedRoles" let-row>
          <fieldset class="roles" [disabled]="saving() === row.name">
            <legend class="sr-only">Allowed roles for {{ row.name }}</legend>
            @for (role of roles; track role) {
              <label class="checkbox small">
                <input type="checkbox" [checked]="row.allowedRoles.includes(role)" (change)="toggleRole(row, role, $event)" />
                {{ role }}
              </label>
            }
            @if (saving() === row.name) { <app-spinner size="sm" /> }
          </fieldset>
        </ng-template>
      </app-data-table>
    </div>
  `,
  styles: `
    .name { font-weight: 600; }
    .flags { margin-top: 4px; }
    .roles { border: 0; margin: 0; padding: 0; display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
    .switch { position: relative; display: inline-block; width: 38px; height: 22px; cursor: pointer; }
    .switch input { position: absolute; opacity: 0; inset: 0; cursor: pointer; margin: 0; }
    .track { position: absolute; inset: 0; background: var(--color-border-strong); border-radius: 999px; transition: background var(--transition); }
    .track::after {
      content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%;
      background: #fff; box-shadow: var(--shadow-sm); transition: transform var(--transition);
    }
    .switch input:checked + .track { background: var(--color-success); }
    .switch input:checked + .track::after { transform: translateX(16px); }
    .switch input:focus-visible + .track { box-shadow: var(--focus-ring); }
    .switch input:disabled + .track { opacity: 0.5; }
  `,
})
export class AgentToolsComponent {
  private readonly api = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  readonly key = input.required<string>();
  protected readonly roles = ROLES;
  protected readonly tools = signal<AgentTool[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal<string | null>(null);

  protected readonly columns: TableColumn<AgentTool>[] = [
    { key: 'name', label: 'Tool' },
    { key: 'risk', label: 'Risk', width: '100px' },
    { key: 'enabled', label: 'Enabled', width: '90px' },
    { key: 'allowedRoles', label: 'Allowed roles' },
  ];

  constructor() {
    effect(() => {
      this.key();
      untracked(() => void this.load());
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.tools.set(await firstValueFrom(this.api.getTools(this.key())));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }

  protected riskTone(risk: string) {
    const r = (risk ?? '').toLowerCase();
    if (r === 'low') return 'success' as const;
    if (r === 'medium') return 'warning' as const;
    if (r === 'high' || r === 'critical') return 'danger' as const;
    return statusTone(risk);
  }

  protected toggleEnabled(tool: AgentTool, event: Event): void {
    const input = event.target as HTMLInputElement;
    void this.update(tool, { enabled: input.checked, allowedRoles: tool.allowedRoles }, input);
  }

  protected toggleRole(tool: AgentTool, role: string, event: Event): void {
    const input = event.target as HTMLInputElement;
    const set = new Set(tool.allowedRoles);
    if (input.checked) set.add(role);
    else set.delete(role);
    void this.update(tool, { enabled: tool.enabled, allowedRoles: ROLES.filter((r) => set.has(r)) }, input);
  }

  private async update(tool: AgentTool, body: { enabled: boolean; allowedRoles: string[] }, input: HTMLInputElement): Promise<void> {
    this.saving.set(tool.name);
    try {
      const updated = await firstValueFrom(this.api.updateTool(this.key(), tool.name, body));
      this.tools.update((list) => list.map((t) => (t.name === tool.name ? { ...t, ...updated } : t)));
      this.toast.success(`${tool.name} updated.`);
    } catch {
      // Revert the checkbox the user just toggled (error toast is shown globally).
      input.checked = !input.checked;
    } finally {
      this.saving.set(null);
    }
  }
}
