import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Integration } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';

@Component({
  selector: 'app-integrations',
  imports: [PageHeaderComponent, DataTableComponent, CellDefDirective, BadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Integrations" subtitle="Back-end systems each agent connects to (read-only).">
        <button appButton (click)="load()" [loading]="loading()">Refresh</button>
      </app-page-header>
      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" caption="Integrations" emptyTitle="No integrations configured">
        <ng-template appCell="mode" let-row>
          <app-badge [tone]="row.mode === 'Live' ? 'success' : 'demo'">{{ row.mode }}</app-badge>
        </ng-template>
        <ng-template appCell="baseUrl" let-row><span class="mono small">{{ row.baseUrl || '—' }}</span></ng-template>
        <ng-template appCell="healthy" let-row>
          <app-badge [tone]="row.healthy ? 'success' : 'danger'" [dot]="true">{{ row.healthy ? 'Healthy' : 'Unhealthy' }}</app-badge>
        </ng-template>
      </app-data-table>
    </div>
  `,
})
export class IntegrationsComponent {
  private readonly api = inject(AdminApiService);
  protected readonly rows = signal<Integration[]>([]);
  protected readonly loading = signal(false);
  protected readonly columns: TableColumn<Integration>[] = [
    { key: 'agentKey', label: 'Agent' },
    { key: 'name', label: 'Integration' },
    { key: 'mode', label: 'Mode' },
    { key: 'baseUrl', label: 'Base URL', hideOnMobile: true },
    { key: 'healthy', label: 'Health' },
  ];

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.rows.set(await firstValueFrom(this.api.getIntegrations()));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
