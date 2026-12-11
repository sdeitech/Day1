import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { UsageRow } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { formatMoney } from '../../../core/utils/format';
import { BarChartComponent, BarDatum } from '../../../shared/components/bar-chart.component';
import { CardComponent } from '../../../shared/components/card.component';
import { DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { StatTileComponent } from '../../../shared/components/stat-tile.component';

@Component({
  selector: 'app-usage',
  imports: [DecimalPipe, FormsModule, PageHeaderComponent, CardComponent, BarChartComponent, DataTableComponent, StatTileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Usage & cost" subtitle="LLM token consumption and estimated cost.">
        <div class="field inline">
          <label for="days">Period</label>
          <select id="days" class="select" [ngModel]="days()" (ngModelChange)="setDays($event)">
            <option [ngValue]="7">Last 7 days</option>
            <option [ngValue]="30">Last 30 days</option>
            <option [ngValue]="90">Last 90 days</option>
          </select>
        </div>
      </app-page-header>

      <section class="tiles" aria-label="Totals">
        <app-stat-tile label="Requests" [value]="(totals().requests | number) ?? '0'" />
        <app-stat-tile label="Prompt tokens" [value]="(totals().promptTokens | number) ?? '0'" tone="info" />
        <app-stat-tile label="Completion tokens" [value]="(totals().completionTokens | number) ?? '0'" tone="info" />
        <app-stat-tile label="Estimated cost" [value]="money(totals().cost)" tone="success" />
      </section>

      <div class="grid-2 charts">
        <app-card title="Tokens per day">
          <app-bar-chart [data]="tokensByDay()" ariaLabel="Total tokens per day" />
        </app-card>
        <app-card title="Estimated cost per day">
          <app-bar-chart [data]="costByDay()" color="var(--color-success)" [format]="moneyFormat" ariaLabel="Estimated cost per day" />
        </app-card>
      </div>

      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" caption="Usage by day and agent" emptyTitle="No usage recorded" />
    </div>
  `,
  styles: `
    .inline { min-width: 160px; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 14px; margin-bottom: 18px; }
    .charts { margin-bottom: 18px; }
  `,
})
export class UsageComponent {
  private readonly api = inject(AdminApiService);
  protected readonly days = signal(30);
  protected readonly rows = signal<UsageRow[]>([]);
  protected readonly loading = signal(false);

  protected readonly moneyFormat = (v: number) => formatMoney(v, 'USD');

  protected readonly columns: TableColumn<UsageRow>[] = [
    { key: 'date', label: 'Date', value: (r) => r.date.slice(0, 10) },
    { key: 'agentKey', label: 'Agent' },
    { key: 'requests', label: 'Requests', align: 'right', value: (r) => r.requests.toLocaleString() },
    { key: 'promptTokens', label: 'Prompt tokens', align: 'right', value: (r) => r.promptTokens.toLocaleString(), hideOnMobile: true },
    { key: 'completionTokens', label: 'Completion tokens', align: 'right', value: (r) => r.completionTokens.toLocaleString(), hideOnMobile: true },
    { key: 'estimatedCost', label: 'Est. cost', align: 'right', value: (r) => formatMoney(r.estimatedCost, 'USD') },
  ];

  private readonly byDay = computed(() => {
    const map = new Map<string, { tokens: number; cost: number }>();
    for (const r of this.rows()) {
      const day = r.date.slice(0, 10);
      const agg = map.get(day) ?? { tokens: 0, cost: 0 };
      agg.tokens += (r.promptTokens ?? 0) + (r.completionTokens ?? 0);
      agg.cost += r.estimatedCost ?? 0;
      map.set(day, agg);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  });

  protected readonly tokensByDay = computed<BarDatum[]>(() => this.byDay().map(([label, v]) => ({ label, value: v.tokens })));
  protected readonly costByDay = computed<BarDatum[]>(() => this.byDay().map(([label, v]) => ({ label, value: v.cost })));
  protected readonly totals = computed(() =>
    this.rows().reduce(
      (t, r) => ({
        requests: t.requests + (r.requests ?? 0),
        promptTokens: t.promptTokens + (r.promptTokens ?? 0),
        completionTokens: t.completionTokens + (r.completionTokens ?? 0),
        cost: t.cost + (r.estimatedCost ?? 0),
      }),
      { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0 },
    ),
  );

  constructor() {
    void this.load();
  }

  protected setDays(days: number): void {
    this.days.set(days);
    void this.load();
  }

  protected money(v: number): string {
    return formatMoney(v, 'USD');
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      const rows = await firstValueFrom(this.api.getUsage(this.days()));
      this.rows.set([...rows].sort((a, b) => b.date.localeCompare(a.date) || a.agentKey.localeCompare(b.agentKey)));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
