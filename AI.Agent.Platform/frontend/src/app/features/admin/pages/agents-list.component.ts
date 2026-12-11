import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AgentConfig } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';

@Component({
  selector: 'app-agents-list',
  imports: [DatePipe, RouterLink, PageHeaderComponent, DataTableComponent, CellDefDirective, BadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Agents" subtitle="Configure assistants, prompts and tools.">
        <button appButton (click)="load()" [loading]="loading()">Refresh</button>
      </app-page-header>
      <app-data-table
        [columns]="columns"
        [rows]="agents()"
        [loading]="loading()"
        [clickable]="true"
        (rowClick)="open($event)"
        caption="Agents"
        emptyTitle="No agents configured"
      >
        <ng-template appCell="name" let-row>
          <div class="name">{{ row.name }}</div>
          <div class="muted small">{{ row.key }} · {{ row.agentType }}</div>
        </ng-template>
        <ng-template appCell="enabled" let-row>
          <app-badge [tone]="row.enabled ? 'success' : 'neutral'" [dot]="true">{{ row.enabled ? 'Enabled' : 'Disabled' }}</app-badge>
        </ng-template>
        <ng-template appCell="updatedAt" let-row>{{ row.updatedAt | date: 'medium' }}</ng-template>
        <ng-template appCell="actions" let-row>
          <div class="actions end" (click)="$event.stopPropagation()">
            <a appButton size="sm" variant="ghost" [routerLink]="['/admin/agents', row.key, 'prompts']">Prompts</a>
            <a appButton size="sm" variant="ghost" [routerLink]="['/admin/agents', row.key, 'tools']">Tools</a>
            <a appButton size="sm" variant="secondary" [routerLink]="['/admin/agents', row.key]">Configure</a>
          </div>
        </ng-template>
      </app-data-table>
    </div>
  `,
  styles: `.name { font-weight: 600; }`,
})
export class AgentsListComponent {
  private readonly api = inject(AdminApiService);
  private readonly router = inject(Router);
  protected readonly agents = signal<AgentConfig[]>([]);
  protected readonly loading = signal(false);

  protected readonly columns: TableColumn<AgentConfig>[] = [
    { key: 'name', label: 'Agent' },
    { key: 'enabled', label: 'Status' },
    { key: 'model', label: 'Model', value: (r) => `${r.llmProvider} · ${r.model}`, hideOnMobile: true },
    { key: 'version', label: 'Version', align: 'right', hideOnMobile: true },
    { key: 'updatedAt', label: 'Updated', hideOnMobile: true },
    { key: 'actions', label: '', align: 'right' },
  ];

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.agents.set(await firstValueFrom(this.api.getAgents()));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }

  protected open(agent: AgentConfig): void {
    void this.router.navigate(['/admin/agents', agent.key]);
  }
}
