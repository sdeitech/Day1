import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { AuditLog } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { PaginatorComponent } from '../../../shared/components/paginator.component';

@Component({
  selector: 'app-audit-logs',
  imports: [DatePipe, PageHeaderComponent, DataTableComponent, CellDefDirective, PaginatorComponent, BadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Audit logs" subtitle="Security-relevant actions recorded by the platform.">
        <button appButton (click)="load()" [loading]="loading()">Refresh</button>
      </app-page-header>
      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" caption="Audit logs" emptyTitle="No audit entries">
        <ng-template appCell="createdAt" let-row><span class="nowrap">{{ row.createdAt | date: 'medium' }}</span></ng-template>
        <ng-template appCell="action" let-row><app-badge tone="info">{{ row.action }}</app-badge></ng-template>
        <ng-template appCell="entity" let-row>
          <div>{{ row.entityType }}</div>
          @if (row.entityId) { <div class="mono small muted">{{ row.entityId }}</div> }
        </ng-template>
        <ng-template appCell="details" let-row><span class="details small" [attr.title]="row.details">{{ row.details || '—' }}</span></ng-template>
      </app-data-table>
      <app-paginator [page]="page()" [pageSize]="pageSize" [total]="total()" (pageChange)="goTo($event)" />
    </div>
  `,
  styles: `.details { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; max-width: 480px; }`,
})
export class AuditLogsComponent {
  private readonly api = inject(AdminApiService);
  protected readonly rows = signal<AuditLog[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly loading = signal(false);
  protected readonly pageSize = 50;

  protected readonly columns: TableColumn<AuditLog>[] = [
    { key: 'createdAt', label: 'Time' },
    { key: 'action', label: 'Action' },
    { key: 'entity', label: 'Entity' },
    { key: 'userId', label: 'User', hideOnMobile: true },
    { key: 'details', label: 'Details', hideOnMobile: true },
  ];

  constructor() {
    void this.load();
  }

  protected goTo(page: number): void {
    this.page.set(page);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await firstValueFrom(this.api.getAuditLogs(this.page(), this.pageSize));
      this.rows.set(res.items ?? []);
      this.total.set(res.total ?? 0);
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
