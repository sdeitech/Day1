import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LlmProvider } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';

@Component({
  selector: 'app-llm-providers',
  imports: [PageHeaderComponent, DataTableComponent, CellDefDirective, BadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="LLM providers" subtitle="Language model providers available to agents (read-only). Secrets are never shown.">
        <button appButton (click)="load()" [loading]="loading()">Refresh</button>
      </app-page-header>
      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" caption="LLM providers" emptyTitle="No providers configured">
        <ng-template appCell="model" let-row><span class="mono">{{ row.model }}</span></ng-template>
        <ng-template appCell="baseUrl" let-row><span class="mono small">{{ row.baseUrl || '—' }}</span></ng-template>
        <ng-template appCell="configured" let-row>
          <app-badge [tone]="row.configured ? 'success' : 'neutral'" [dot]="true">{{ row.configured ? 'Yes' : 'No' }}</app-badge>
        </ng-template>
      </app-data-table>
    </div>
  `,
})
export class LlmProvidersComponent {
  private readonly api = inject(AdminApiService);
  protected readonly rows = signal<LlmProvider[]>([]);
  protected readonly loading = signal(false);
  protected readonly columns: TableColumn<LlmProvider>[] = [
    { key: 'name', label: 'Provider' },
    { key: 'model', label: 'Model' },
    { key: 'baseUrl', label: 'Base URL', hideOnMobile: true },
    { key: 'configured', label: 'Configured' },
  ];

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.rows.set(await firstValueFrom(this.api.getLlmProviders()));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
