import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TransactionRow } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { DemoBadgeComponent, StatusBadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';

@Component({
  selector: 'app-transactions',
  imports: [DatePipe, FormsModule, RouterLink, PageHeaderComponent, DataTableComponent, CellDefDirective, StatusBadgeComponent, DemoBadgeComponent, ButtonComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Transactions" subtitle="Bookings, orders and cancellations executed by agents." />
      <form class="toolbar" (ngSubmit)="load()">
        <div class="field">
          <label for="t-status">Status</label>
          <input id="t-status" class="input" name="status" [(ngModel)]="status" list="tx-status" placeholder="Any status" />
          <datalist id="tx-status">
            <option value="Pending"></option><option value="Completed"></option><option value="Failed"></option><option value="Cancelled"></option>
          </datalist>
        </div>
        <button appButton variant="primary" type="submit" [loading]="loading()">Apply</button>
      </form>
      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" caption="Transactions" emptyTitle="No transactions found">
        <ng-template appCell="reference" let-row><span class="mono">{{ row.reference }}</span></ng-template>
        <ng-template appCell="status" let-row><app-status-badge [status]="row.status" /></ng-template>
        <ng-template appCell="amount" let-row>{{ row.amount === null || row.amount === undefined ? '—' : (row.amount | money: row.currency) }}</ng-template>
        <ng-template appCell="isDemo" let-row>
          @if (row.isDemo) { <app-demo-badge /> } @else { <span class="muted small">Live</span> }
        </ng-template>
        <ng-template appCell="createdAt" let-row>{{ row.createdAt | date: 'short' }}</ng-template>
        <ng-template appCell="conversationId" let-row>
          @if (row.conversationId) { <a [routerLink]="['/admin/conversations', row.conversationId]">View</a> } @else { — }
        </ng-template>
      </app-data-table>
    </div>
  `,
})
export class TransactionsComponent {
  private readonly api = inject(AdminApiService);
  protected readonly rows = signal<TransactionRow[]>([]);
  protected readonly loading = signal(false);
  protected status = '';

  protected readonly columns: TableColumn<TransactionRow>[] = [
    { key: 'reference', label: 'Reference' },
    { key: 'agentKey', label: 'Agent', hideOnMobile: true },
    { key: 'kind', label: 'Kind' },
    { key: 'status', label: 'Status' },
    { key: 'amount', label: 'Amount', align: 'right' },
    { key: 'isDemo', label: 'Mode' },
    { key: 'createdAt', label: 'Created', hideOnMobile: true },
    { key: 'conversationId', label: 'Conversation', hideOnMobile: true },
  ];

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.rows.set(await firstValueFrom(this.api.getTransactions(this.status.trim() || undefined)));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
