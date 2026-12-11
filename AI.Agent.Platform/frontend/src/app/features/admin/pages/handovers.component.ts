import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Handover } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { statusTone } from '../../../core/utils/format';
import { BadgeComponent, StatusBadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { ModalComponent } from '../../../shared/components/modal.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { ToastService } from '../../../shared/services/toast.service';

@Component({
  selector: 'app-handovers',
  imports: [DatePipe, FormsModule, RouterLink, PageHeaderComponent, DataTableComponent, CellDefDirective, StatusBadgeComponent, BadgeComponent, ButtonComponent, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Human handovers" subtitle="Conversations escalated to a human team member." />
      <form class="toolbar" (ngSubmit)="load()">
        <div class="field">
          <label for="h-status">Status</label>
          <select id="h-status" class="select" name="status" [(ngModel)]="status" (ngModelChange)="load()">
            <option value="">All</option>
            <option value="Pending">Pending</option>
            <option value="Assigned">Assigned</option>
            <option value="Resolved">Resolved</option>
          </select>
        </div>
        <button appButton type="submit" [loading]="loading()">Refresh</button>
      </form>

      <app-data-table [columns]="columns" [rows]="rows()" [loading]="loading()" caption="Handovers" emptyTitle="No handovers" emptyMessage="Nothing needs human attention right now.">
        <ng-template appCell="reason" let-row>
          <div>{{ row.reason }}</div>
          <div class="muted small">{{ row.agentKey }} · <a [routerLink]="['/admin/conversations', row.conversationId]">conversation</a></div>
          @if (row.resolutionNotes) { <div class="small notes">Notes: {{ row.resolutionNotes }}</div> }
        </ng-template>
        <ng-template appCell="priority" let-row><app-badge [tone]="priorityTone(row.priority)">{{ row.priority }}</app-badge></ng-template>
        <ng-template appCell="status" let-row><app-status-badge [status]="row.status" /></ng-template>
        <ng-template appCell="createdAt" let-row>{{ row.createdAt | date: 'short' }}</ng-template>
        <ng-template appCell="actions" let-row>
          @if (!isResolved(row)) {
            <div class="actions end">
              @if (!row.assignedTo) {
                <button appButton size="sm" [loading]="busyId() === row.id" [disabled]="!!busyId()" (click)="assign(row)">Assign to me</button>
              }
              <button appButton size="sm" variant="primary" [disabled]="!!busyId()" (click)="openResolve(row)">Resolve</button>
            </div>
          }
        </ng-template>
      </app-data-table>
    </div>

    @if (resolving(); as h) {
      <app-modal title="Resolve handover" (closed)="resolving.set(null)">
        <form id="resolve-form" class="stack" (ngSubmit)="resolve(h)">
          <p class="muted small">{{ h.reason }}</p>
          <div class="field">
            <label for="notes">Resolution notes</label>
            <textarea id="notes" class="textarea" name="notes" [(ngModel)]="notes" rows="4" required placeholder="What was done for the customer?"></textarea>
          </div>
          <label class="checkbox"><input type="checkbox" name="returnToAgent" [(ngModel)]="returnToAgent" /> Return the conversation to the AI agent</label>
        </form>
        <div modal-footer>
          <button appButton (click)="resolving.set(null)">Cancel</button>
          <button appButton variant="primary" type="submit" form="resolve-form" [loading]="busyId() === h.id" [disabled]="!notes.trim() || !!busyId()">Resolve</button>
        </div>
      </app-modal>
    }
  `,
  styles: `.notes { margin-top: 4px; color: var(--color-text-muted); }`,
})
export class HandoversComponent {
  private readonly api = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly rows = signal<Handover[]>([]);
  protected readonly loading = signal(false);
  protected readonly busyId = signal<string | null>(null);
  protected readonly resolving = signal<Handover | null>(null);
  protected status = 'Pending';
  protected notes = '';
  protected returnToAgent = true;

  protected readonly columns: TableColumn<Handover>[] = [
    { key: 'reason', label: 'Reason' },
    { key: 'priority', label: 'Priority' },
    { key: 'status', label: 'Status' },
    { key: 'assignedTo', label: 'Assigned to', hideOnMobile: true },
    { key: 'createdAt', label: 'Created', hideOnMobile: true },
    { key: 'actions', label: '', align: 'right' },
  ];

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.rows.set(await firstValueFrom(this.api.getHandovers(this.status || undefined)));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }

  protected isResolved(h: Handover): boolean {
    return /resolv|closed/i.test(h.status ?? '');
  }

  protected priorityTone(p: string) {
    const v = (p ?? '').toLowerCase();
    if (v === 'high' || v === 'urgent' || v === 'critical') return 'danger' as const;
    if (v === 'medium' || v === 'normal') return 'warning' as const;
    return statusTone(p) === 'danger' ? ('danger' as const) : ('neutral' as const);
  }

  protected async assign(h: Handover): Promise<void> {
    this.busyId.set(h.id);
    try {
      const updated = await firstValueFrom(this.api.assignHandover(h.id));
      this.replace(updated);
      this.toast.success('Handover assigned to you.');
    } catch {
      /* handled globally */
    } finally {
      this.busyId.set(null);
    }
  }

  protected openResolve(h: Handover): void {
    this.notes = '';
    this.returnToAgent = true;
    this.resolving.set(h);
  }

  protected async resolve(h: Handover): Promise<void> {
    if (!this.notes.trim()) return;
    this.busyId.set(h.id);
    try {
      const updated = await firstValueFrom(this.api.resolveHandover(h.id, { notes: this.notes.trim(), returnToAgent: this.returnToAgent }));
      this.replace(updated);
      this.resolving.set(null);
      this.toast.success('Handover resolved.');
    } catch {
      /* handled globally */
    } finally {
      this.busyId.set(null);
    }
  }

  private replace(updated: Handover): void {
    this.rows.update((list) => list.map((r) => (r.id === updated.id ? updated : r)));
  }
}
