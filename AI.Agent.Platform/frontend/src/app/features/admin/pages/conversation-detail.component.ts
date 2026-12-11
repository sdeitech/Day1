import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { Router } from '@angular/router';
import { ButtonComponent } from '../../../shared/components/button.component';
import { ConfirmDialogService } from '../../../shared/services/confirm-dialog.service';
import { ToastService } from '../../../shared/services/toast.service';
import { AdminConversationDetail, ToolExecution } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { DemoBadgeComponent, StatusBadgeComponent } from '../../../shared/components/badge.component';
import { CardComponent } from '../../../shared/components/card.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { LoadingComponent } from '../../../shared/components/spinner.component';

@Component({
  selector: 'app-conversation-detail',
  imports: [DatePipe, ButtonComponent, PageHeaderComponent, CardComponent, DataTableComponent, CellDefDirective, StatusBadgeComponent, DemoBadgeComponent, LoadingComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Conversation" [subtitle]="id()" [breadcrumbs]="[{ label: 'Conversations', link: '/admin/conversations' }, { label: id().slice(0, 8) + '…' }]">
        @if (detail()) {
          <button appButton variant="danger" [loading]="deleting()" (click)="remove()">Delete conversation</button>
        }
      </app-page-header>
      @if (loading() && !detail()) {
        <app-loading text="Loading conversation…" />
      } @else if (detail(); as d) {
        <div class="meta">
          <span><span class="muted">Agent</span> <strong>{{ d.agentKey }}</strong></span>
          @if (d.userId) { <span><span class="muted">User</span> <strong>{{ d.userId }}</strong></span> }
          <span><span class="muted">Status</span> <app-status-badge [status]="d.status" /></span>
          <span><span class="muted">Workflow</span> <app-status-badge [status]="d.workflowState" /></span>
          @if (d.isDemo) { <app-demo-badge /> }
        </div>
        <div class="grid-2">
          <app-card title="Transcript" [subtitle]="d.messages.length + ' messages'">
            <ol class="transcript">
              @for (m of d.messages; track m.id) {
                <li [class]="m.role">
                  <div class="who"><strong>{{ m.role }}</strong> <time class="muted small">{{ m.createdAt | date: 'medium' }}</time></div>
                  <p>{{ m.content }}</p>
                </li>
              } @empty {
                <app-empty-state title="No messages" />
              }
            </ol>
          </app-card>
          <div>
            <h2 class="sec">Tool executions</h2>
            <app-data-table [columns]="toolColumns" [rows]="d.toolExecutions" caption="Tool executions" emptyTitle="No tool calls">
              <ng-template appCell="toolName" let-row>
                <span class="mono">{{ row.toolName }}</span>
                @if (row.error) { <div class="err small">{{ row.error }}</div> }
              </ng-template>
              <ng-template appCell="status" let-row><app-status-badge [status]="row.status" /></ng-template>
              <ng-template appCell="createdAt" let-row>{{ row.createdAt | date: 'mediumTime' }}</ng-template>
            </app-data-table>
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .meta { display: flex; flex-wrap: wrap; gap: 18px; align-items: center; margin-bottom: 18px; }
    .meta > span { display: inline-flex; gap: 6px; align-items: center; }
    .sec { font-size: 1rem; margin-bottom: 10px; }
    .transcript { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; max-height: 70vh; overflow-y: auto; }
    .transcript li { padding: 10px 12px; border-radius: var(--radius); background: var(--color-surface-alt); border: 1px solid var(--color-border); }
    .transcript li.user { background: var(--color-primary-soft); border-color: #c7d2fe; }
    .transcript li.tool, .transcript li.system { background: #fefce8; border-color: #fde68a; }
    .who { display: flex; justify-content: space-between; gap: 8px; text-transform: capitalize; font-size: 0.8rem; margin-bottom: 4px; }
    p { white-space: pre-wrap; word-break: break-word; }
    .err { color: var(--color-danger); }
  `,
})
export class ConversationDetailComponent {
  private readonly api = inject(AdminApiService);
  private readonly router = inject(Router);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  protected readonly deleting = signal(false);
  readonly id = input.required<string>();
  protected readonly detail = signal<AdminConversationDetail | null>(null);
  protected readonly loading = signal(false);

  protected readonly toolColumns: TableColumn<ToolExecution>[] = [
    { key: 'toolName', label: 'Tool' },
    { key: 'status', label: 'Status' },
    { key: 'durationMs', label: 'Duration', align: 'right', value: (r) => `${r.durationMs} ms` },
    { key: 'createdAt', label: 'Time' },
  ];

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected async remove(): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Delete this conversation?',
      message: 'The transcript, workflow state, confirmations, tool logs, handovers and feedback will be permanently deleted. Booking/order records are kept. This is recorded in the audit log and cannot be undone.',
      confirmText: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;
    this.deleting.set(true);
    try {
      await firstValueFrom(this.api.deleteConversation(this.id()));
      this.toast.success('Conversation deleted.');
      await this.router.navigate(['/admin/conversations']);
    } catch {
      /* error toast shown by the global error interceptor */
    } finally {
      this.deleting.set(false);
    }
  }

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    try {
      this.detail.set(await firstValueFrom(this.api.getConversation(id)));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }
}
