import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { PromptVersion } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CardComponent } from '../../../shared/components/card.component';
import { EmptyStateComponent } from '../../../shared/components/empty-state.component';
import { ModalComponent } from '../../../shared/components/modal.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { LoadingComponent } from '../../../shared/components/spinner.component';
import { ConfirmDialogService } from '../../../shared/services/confirm-dialog.service';
import { ToastService } from '../../../shared/services/toast.service';
import { AgentTabsComponent } from '../components/agent-tabs.component';

@Component({
  selector: 'app-agent-prompts',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    PageHeaderComponent,
    AgentTabsComponent,
    CardComponent,
    BadgeComponent,
    ButtonComponent,
    EmptyStateComponent,
    LoadingComponent,
    ModalComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header title="System prompts" [subtitle]="'Versioned prompts for ' + key()"
        [breadcrumbs]="[{ label: 'Agents', link: '/admin/agents' }, { label: key(), link: ['/admin/agents', key()] }, { label: 'Prompts' }]">
        <button appButton variant="primary" (click)="openCreate()">+ New version</button>
      </app-page-header>
      <app-agent-tabs [agentKey]="key()" />

      @if (loading() && !prompts().length) {
        <app-loading text="Loading prompts…" />
      } @else if (!prompts().length) {
        <app-empty-state title="No prompt versions" message="Create the first system prompt version for this agent.">
          <button appButton variant="primary" (click)="openCreate()">Create prompt</button>
        </app-empty-state>
      } @else {
        <div class="split">
          <app-card title="Versions" [flush]="true">
            <ul class="versions" role="listbox" aria-label="Prompt versions">
              @for (p of prompts(); track p.id) {
                <li>
                  <button type="button" class="ver" role="option" [attr.aria-selected]="p.id === selected()?.id" [class.sel]="p.id === selected()?.id" (click)="selectedId.set(p.id)">
                    <span class="row">
                      <strong>v{{ p.version }}</strong>
                      @if (p.isActive) { <app-badge tone="success" [dot]="true">Active</app-badge> }
                    </span>
                    <span class="muted small">{{ p.createdAt | date: 'medium' }}{{ p.createdBy ? ' · ' + p.createdBy : '' }}</span>
                    @if (p.notes) { <span class="small notes truncate">{{ p.notes }}</span> }
                  </button>
                </li>
              }
            </ul>
          </app-card>

          @if (selected(); as p) {
            <app-card [title]="'Version ' + p.version" [subtitle]="p.notes">
              <div card-actions class="row">
                <button appButton size="sm" (click)="openCreate(p.content)">Copy to new version</button>
                @if (!p.isActive) {
                  <button appButton size="sm" variant="primary" [loading]="activating() === p.id" (click)="activate(p)">Activate</button>
                }
              </div>
              <pre class="content">{{ p.content }}</pre>
            </app-card>
          }
        </div>
      }
    </div>

    @if (creating()) {
      <app-modal title="New prompt version" width="760px" (closed)="creating.set(false)">
        <form [formGroup]="form" id="prompt-form" (ngSubmit)="create()" class="stack" novalidate>
          <div class="field">
            <label for="content">Prompt content</label>
            <textarea id="content" class="textarea code" formControlName="content" required></textarea>
            @if (form.controls.content.touched && form.controls.content.invalid) { <span class="error">Content is required.</span> }
          </div>
          <div class="field">
            <label for="notes">Change notes</label>
            <input id="notes" class="input" formControlName="notes" placeholder="What changed and why?" />
          </div>
          <label class="checkbox"><input type="checkbox" formControlName="activate" /> Activate this version immediately</label>
        </form>
        <div modal-footer>
          <button appButton (click)="creating.set(false)">Cancel</button>
          <button appButton variant="primary" type="submit" form="prompt-form" [loading]="saving()" [disabled]="saving()">Create version</button>
        </div>
      </app-modal>
    }
  `,
  styles: `
    .split { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: start; }
    @media (max-width: 900px) { .split { grid-template-columns: 1fr; } }
    .versions { list-style: none; margin: 0; padding: 0 8px 8px; display: flex; flex-direction: column; gap: 2px; max-height: 65vh; overflow-y: auto; }
    .ver {
      width: 100%; text-align: left; font: inherit; color: inherit; background: transparent; cursor: pointer;
      display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: var(--radius-sm); border: 1px solid transparent;
    }
    .ver:hover { background: var(--color-surface-sunken); }
    .ver.sel { background: var(--color-primary-soft); border-color: #c7d2fe; }
    .notes { color: var(--color-text-muted); }
    .content {
      background: var(--color-surface-alt); border: 1px solid var(--color-border); border-radius: var(--radius-sm);
      padding: 14px; max-height: 65vh; overflow: auto; line-height: 1.55;
    }
  `,
})
export class AgentPromptsComponent {
  private readonly api = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmDialogService);

  readonly key = input.required<string>();

  protected readonly prompts = signal<PromptVersion[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly creating = signal(false);
  protected readonly activating = signal<string | null>(null);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly selected = computed<PromptVersion | null>(() => {
    const list = this.prompts();
    return list.find((p) => p.id === this.selectedId()) ?? list.find((p) => p.isActive) ?? list[0] ?? null;
  });

  protected readonly form = inject(FormBuilder).nonNullable.group({
    content: ['', Validators.required],
    notes: [''],
    activate: [true],
  });

  constructor() {
    effect(() => {
      this.key();
      untracked(() => void this.load());
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const list = await firstValueFrom(this.api.getPrompts(this.key()));
      this.prompts.set([...list].sort((a, b) => b.version - a.version));
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }

  protected openCreate(content?: string): void {
    const active = this.prompts().find((p) => p.isActive);
    this.form.reset({ content: content ?? active?.content ?? '', notes: '', activate: true });
    this.creating.set(true);
  }

  async create(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    try {
      const created = await firstValueFrom(this.api.createPrompt(this.key(), this.form.getRawValue()));
      this.toast.success(`Prompt version ${created.version} created${created.isActive ? ' and activated' : ''}.`);
      this.creating.set(false);
      this.selectedId.set(created.id);
      await this.load();
    } catch {
      /* handled globally */
    } finally {
      this.saving.set(false);
    }
  }

  async activate(p: PromptVersion): Promise<void> {
    const ok = await this.confirm.confirm({
      title: `Activate version ${p.version}?`,
      message: 'New conversations will use this system prompt immediately.',
      confirmText: 'Activate',
    });
    if (!ok) return;
    this.activating.set(p.id);
    try {
      await firstValueFrom(this.api.activatePrompt(this.key(), p.id));
      this.toast.success(`Version ${p.version} is now active.`);
      await this.load();
    } catch {
      /* handled globally */
    } finally {
      this.activating.set(null);
    }
  }
}
