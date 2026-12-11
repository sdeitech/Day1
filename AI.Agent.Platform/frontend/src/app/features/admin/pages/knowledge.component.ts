import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AgentConfig, KnowledgeDocument } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { StatusBadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CardComponent } from '../../../shared/components/card.component';
import { CellDefDirective, DataTableComponent, TableColumn } from '../../../shared/components/data-table.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { ConfirmDialogService } from '../../../shared/services/confirm-dialog.service';
import { ToastService } from '../../../shared/services/toast.service';

const ACCEPT = ['.txt', '.md', '.pdf'];
const MAX_BYTES = 20 * 1024 * 1024;

@Component({
  selector: 'app-knowledge',
  imports: [DatePipe, FormsModule, PageHeaderComponent, CardComponent, DataTableComponent, CellDefDirective, StatusBadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="Knowledge base" subtitle="Documents used for retrieval-augmented answers (RAG)." />

      <app-card title="Upload document" subtitle="Accepted formats: .txt, .md, .pdf">
        <form class="upload" (ngSubmit)="upload()">
          <div class="field">
            <label for="k-agent">Agent</label>
            <select id="k-agent" class="select" name="uploadAgent" [(ngModel)]="uploadAgent" required>
              <option value="" disabled>Select an agent</option>
              @for (a of agents(); track a.key) { <option [value]="a.key">{{ a.name }}</option> }
            </select>
          </div>
          <div class="field">
            <label for="k-title">Title</label>
            <input id="k-title" class="input" name="title" [(ngModel)]="title" required placeholder="e.g. Cancellation policy" />
          </div>
          <div class="field">
            <label for="k-file">File</label>
            <input #fileInput id="k-file" class="input" type="file" [accept]="accept" (change)="onFile($event)" required />
          </div>
          <button appButton variant="primary" type="submit" [loading]="uploading()" [disabled]="uploading() || !file() || !uploadAgent || !title.trim()">Upload</button>
        </form>
      </app-card>

      <div class="toolbar list-toolbar">
        <div class="field">
          <label for="k-filter">Filter by agent</label>
          <select id="k-filter" class="select" name="filterAgent" [(ngModel)]="filterAgent" (ngModelChange)="load()">
            <option value="">All agents</option>
            @for (a of agents(); track a.key) { <option [value]="a.key">{{ a.name }}</option> }
          </select>
        </div>
        <div class="spacer"></div>
        <button appButton (click)="load()" [loading]="loading()">Refresh</button>
      </div>

      <app-data-table [columns]="columns" [rows]="docs()" [loading]="loading()" caption="Knowledge documents" emptyTitle="No documents" emptyMessage="Upload a document to give agents grounded knowledge.">
        <ng-template appCell="title" let-row>
          <div class="name">{{ row.title }}</div>
          <div class="muted small">{{ row.fileName }} · v{{ row.version }}</div>
        </ng-template>
        <ng-template appCell="status" let-row><app-status-badge [status]="row.status" /></ng-template>
        <ng-template appCell="createdAt" let-row>{{ row.createdAt | date: 'short' }}</ng-template>
        <ng-template appCell="actions" let-row>
          <div class="actions end">
            <button appButton size="sm" [loading]="busyId() === row.id && busyAction() === 'reindex'" [disabled]="!!busyId()" (click)="reindex(row)">Reindex</button>
            <button appButton size="sm" variant="ghost" class="danger" [loading]="busyId() === row.id && busyAction() === 'delete'" [disabled]="!!busyId()" (click)="remove(row)">Delete</button>
          </div>
        </ng-template>
      </app-data-table>
    </div>
  `,
  styles: `
    .upload { display: grid; grid-template-columns: 1fr 1fr 1.3fr auto; gap: 12px; align-items: end; }
    @media (max-width: 900px) { .upload { grid-template-columns: 1fr; } }
    .list-toolbar { margin-top: 24px; }
    .name { font-weight: 600; }
    .danger { color: var(--color-danger) !important; }
  `,
})
export class KnowledgeComponent {
  private readonly api = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  protected readonly accept = ACCEPT.join(',');
  protected readonly agents = signal<AgentConfig[]>([]);
  protected readonly docs = signal<KnowledgeDocument[]>([]);
  protected readonly loading = signal(false);
  protected readonly uploading = signal(false);
  protected readonly file = signal<File | null>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly busyAction = signal<'reindex' | 'delete' | null>(null);
  protected filterAgent = '';
  protected uploadAgent = '';
  protected title = '';

  protected readonly columns: TableColumn<KnowledgeDocument>[] = [
    { key: 'title', label: 'Document' },
    { key: 'agentKey', label: 'Agent' },
    { key: 'status', label: 'Status' },
    { key: 'chunkCount', label: 'Chunks', align: 'right', hideOnMobile: true },
    { key: 'createdAt', label: 'Uploaded', hideOnMobile: true },
    { key: 'actions', label: '', align: 'right' },
  ];

  constructor() {
    firstValueFrom(this.api.getAgents()).then(
      (a) => {
        this.agents.set(a);
        if (!this.uploadAgent && a.length === 1) this.uploadAgent = a[0].key;
      },
      () => undefined,
    );
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.docs.set(await firstValueFrom(this.api.getKnowledge(this.filterAgent || undefined)));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }

  protected onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    if (f) {
      const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
      if (!ACCEPT.includes(ext)) {
        this.toast.warning(`Unsupported file type "${ext}". Use ${ACCEPT.join(', ')}.`);
        input.value = '';
        this.file.set(null);
        return;
      }
      if (f.size > MAX_BYTES) {
        this.toast.warning('File is larger than 20 MB.');
        input.value = '';
        this.file.set(null);
        return;
      }
      if (!this.title.trim()) {
        this.title = f.name.replace(/\.[^.]+$/, '');
      }
    }
    this.file.set(f);
  }

  async upload(): Promise<void> {
    const f = this.file();
    if (!f || !this.uploadAgent || !this.title.trim()) return;
    this.uploading.set(true);
    try {
      const doc = await firstValueFrom(this.api.uploadKnowledge(f, this.uploadAgent, this.title.trim()));
      this.toast.success(`"${doc.title}" uploaded.`);
      this.title = '';
      this.file.set(null);
      const input = this.fileInput()?.nativeElement;
      if (input) input.value = '';
      await this.load();
    } catch {
      /* handled globally */
    } finally {
      this.uploading.set(false);
    }
  }

  async reindex(doc: KnowledgeDocument): Promise<void> {
    this.busyId.set(doc.id);
    this.busyAction.set('reindex');
    try {
      const updated = await firstValueFrom(this.api.reindexKnowledge(doc.id));
      this.docs.update((list) => list.map((d) => (d.id === doc.id ? updated : d)));
      this.toast.success(`Reindexing "${doc.title}".`);
    } catch {
      /* handled globally */
    } finally {
      this.busyId.set(null);
      this.busyAction.set(null);
    }
  }

  async remove(doc: KnowledgeDocument): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Delete document?',
      message: `"${doc.title}" and its ${doc.chunkCount} indexed chunks will be removed from the ${doc.agentKey} knowledge base. This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    this.busyId.set(doc.id);
    this.busyAction.set('delete');
    try {
      await firstValueFrom(this.api.deleteKnowledge(doc.id));
      this.docs.update((list) => list.filter((d) => d.id !== doc.id));
      this.toast.success(`"${doc.title}" deleted.`);
    } catch {
      /* handled globally */
    } finally {
      this.busyId.set(null);
      this.busyAction.set(null);
    }
  }
}
