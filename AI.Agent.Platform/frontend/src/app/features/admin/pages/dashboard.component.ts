import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AgentDashboardRow, DashboardStats } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { formatMoney } from '../../../core/utils/format';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { LoadingComponent } from '../../../shared/components/spinner.component';
import { StatTileComponent } from '../../../shared/components/stat-tile.component';

@Component({
  selector: 'app-dashboard',
  imports: [DecimalPipe, RouterLink, PageHeaderComponent, StatTileComponent, DataTableComponent, CellDefDirective, ButtonComponent, LoadingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Dashboard" subtitle="Platform activity across all agents.">
        <button appButton (click)="load()" [loading]="loading()">Refresh</button>
      </app-page-header>
      @if (stats(); as s) {
        <section class="tiles" aria-label="Key metrics">
          <app-stat-tile label="Conversations" [value]="(s.conversations | number) ?? '0'" [hint]="(s.activeConversations | number) + ' active'" />
          <app-stat-tile label="Transactions" [value]="(s.transactions | number) ?? '0'" [hint]="(s.completedTransactions | number) + ' completed'" tone="success" />
          <app-stat-tile label="Failed transactions" [value]="(s.failedTransactions | number) ?? '0'" [tone]="s.failedTransactions ? 'danger' : 'neutral'" />
          <app-stat-tile label="Pending handovers" [value]="(s.pendingHandovers | number) ?? '0'" [tone]="s.pendingHandovers ? 'warning' : 'neutral'" />
          <app-stat-tile label="Total tokens" [value]="(s.totalTokens | number) ?? '0'" tone="info" />
          <app-stat-tile label="Estimated cost" [value]="money(s.estimatedCost)" tone="info" />
        </section>
        <h2 class="section-title">By agent</h2>
        <app-data-table [columns]="columns" [rows]="s.byAgent" caption="Activity by agent" emptyTitle="No agent activity yet">
          <ng-template appCell="agentKey" let-row>
            <a [routerLink]="['/admin/agents', row.agentKey]">{{ row.agentKey }}</a>
          </ng-template>
        </app-data-table>
      } @else if (loading()) {
        <app-loading text="Loading dashboard…" />
      }
    </div>
  `,
  styles: `
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; margin-bottom: 28px; }
    .section-title { margin-bottom: 12px; }
  `,
})
export class DashboardComponent {
  private readonly api = inject(AdminApiService);
  protected readonly stats = signal<DashboardStats | null>(null);
  protected readonly loading = signal(false);

  protected readonly columns: TableColumn<AgentDashboardRow>[] = [
    { key: 'agentKey', label: 'Agent' },
    { key: 'conversations', label: 'Conversations', align: 'right', value: (r) => r.conversations.toLocaleString() },
    { key: 'transactions', label: 'Transactions', align: 'right', value: (r) => r.transactions.toLocaleString() },
    { key: 'tokens', label: 'Tokens', align: 'right', value: (r) => r.tokens.toLocaleString(), hideOnMobile: true },
    { key: 'cost', label: 'Est. cost', align: 'right', value: (r) => formatMoney(r.cost, 'USD') },
  ];

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.stats.set(await firstValueFrom(this.api.getDashboard()));
    } catch {
      /* toast shown by interceptor */
    } finally {
      this.loading.set(false);
    }
  }

  protected money(v: number): string {
    return formatMoney(v, 'USD');
  }
}
