import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AdminConversationRow, AgentConfig } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { StatusBadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { PaginatorComponent } from '../../../shared/components/paginator.component';

@Component({
  selector: 'app-conversations-list',
  imports: [DatePipe, FormsModule, PageHeaderComponent, DataTableComponent, CellDefDirective, StatusBadgeComponent, ButtonComponent, PaginatorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Conversations" subtitle="Monitor customer conversations across agents." />
      <form class="toolbar" (ngSubmit)="search()">
        <div class="field">
          <label for="f-agent">Agent</label>
          <select id="f-agent" class="select" name="agentKey" [(ngModel)]="agentKey">
            <option value="">All agents</option>
            @for (a of agents(); track a.key) { <option [value]="a.key">{{ a.name }}</option> }
          </select>
        </div>
        <div class="field">
          <label for="f-status">Status</label>
          <input id="f-status" class="input" name="status" [(ngModel)]="status" list="conv-status" placeholder="Any status" />
          <datalist id="conv-status"><option value="Active"></option><option value="Completed"></option><option value="Expired"></option></datalist>
        </div>
        <button appButton variant="primary" type="submit">Apply</button>
        <button appButton type="button" (click)="clear()">Clear</button>
      </form>

      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" [clickable]="true" (rowClick)="open($event)"
        caption="Conversations" emptyTitle="No conversations match these filters">
        <ng-template appCell="id" let-row><span class="mono small">{{ row.id.slice(0, 8) }}…</span></ng-template>
        <ng-template appCell="status" let-row><app-status-badge [status]="row.status" /></ng-template>
        <ng-template appCell="workflowState" let-row><app-status-badge [status]="row.workflowState" /></ng-template>
        <ng-template appCell="lastActivityAt" let-row>{{ row.lastActivityAt | date: 'short' }}</ng-template>
      </app-data-table>
      <app-paginator [page]="page()" [pageSize]="pageSize" [total]="total()" (pageChange)="goTo($event)" />
    </div>
  `,
})
export class ConversationsListComponent {
  private readonly api = inject(AdminApiService);
  private readonly router = inject(Router);

  protected readonly agents = signal<AgentConfig[]>([]);
  protected readonly rows = signal<AdminConversationRow[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly loading = signal(false);
  protected readonly pageSize = 20;
  protected agentKey = '';
  protected status = '';

  protected readonly columns: TableColumn<AdminConversationRow>[] = [
    { key: 'id', label: 'ID' },
    { key: 'agentKey', label: 'Agent' },
    { key: 'userId', label: 'User', hideOnMobile: true },
    { key: 'status', label: 'Status' },
    { key: 'workflowState', label: 'Workflow', hideOnMobile: true },
    { key: 'messageCount', label: 'Messages', align: 'right', hideOnMobile: true },
    { key: 'lastActivityAt', label: 'Last activity' },
  ];

  constructor() {
    firstValueFrom(this.api.getAgents()).then((a) => this.agents.set(a), () => undefined);
    void this.load();
  }

  protected search(): void {
    this.page.set(1);
    void this.load();
  }

  protected clear(): void {
    this.agentKey = '';
    this.status = '';
    this.search();
  }

  protected goTo(page: number): void {
    this.page.set(page);
    void this.load();
  }

  protected open(row: AdminConversationRow): void {
    void this.router.navigate(['/admin/conversations', row.id]);
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await firstValueFrom(
        this.api.getConversations({ agentKey: this.agentKey, status: this.status.trim(), page: this.page(), pageSize: this.pageSize }),
      );
      this.rows.set(res.items ?? []);
      this.total.set(res.total ?? 0);
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
