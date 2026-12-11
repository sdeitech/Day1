import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AgentConfig, AgentConfigUpdate } from '../../../core/models';
import { AdminApiService } from '../../../core/services/admin-api.service';
import { silentErrors } from '../../../core/utils/http-context';
import { errorMessage } from '../../../core/utils/problem-details';
import { ButtonComponent } from '../../../shared/components/button.component';
import { CardComponent } from '../../../shared/components/card.component';
import { PageHeaderComponent } from '../../../shared/components/page-header.component';
import { LoadingComponent } from '../../../shared/components/spinner.component';
import { ToastService } from '../../../shared/services/toast.service';
import { AgentTabsComponent } from '../components/agent-tabs.component';

const toList = (csv: string): string[] =>
  csv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

@Component({
  selector: 'app-agent-detail',
  imports: [DatePipe, ReactiveFormsModule, PageHeaderComponent, CardComponent, ButtonComponent, LoadingComponent, AgentTabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <app-page-header
        [title]="agent()?.name ?? key()"
        [subtitle]="agent() ? 'Version ' + agent()!.version + ' · updated ' + (agent()!.updatedAt | date: 'medium') : null"
        [breadcrumbs]="[{ label: 'Agents', link: '/admin/agents' }, { label: key() }]"
      />
      <app-agent-tabs [agentKey]="key()" />

      @if (conflict()) {
        <div class="alert warning conflict" role="alert">
          <div class="grow">
            <strong>This agent was changed by someone else.</strong>
            <p>Your changes were not saved because the configuration is out of date (version conflict). Reload the latest version and re-apply your edits.</p>
          </div>
          <button appButton variant="secondary" size="sm" (click)="load()">Reload latest</button>
        </div>
      }

      @if (loading() && !agent()) {
        <app-loading text="Loading configuration…" />
      } @else if (agent()) {
        <form [formGroup]="form" (ngSubmit)="save()" class="stack" novalidate>
          <app-card title="General">
            <div class="form-grid">
              <div class="field">
                <label for="name">Display name</label>
                <input id="name" class="input" formControlName="name" required />
              </div>
              <div class="field">
                <label for="agentType">Agent type</label>
                <input id="agentType" class="input" formControlName="agentType" required />
              </div>
              <div class="field full">
                <label for="description">Description</label>
                <textarea id="description" class="textarea" formControlName="description" rows="2"></textarea>
              </div>
              <div class="field full">
                <label for="welcomeMessage">Welcome message</label>
                <textarea id="welcomeMessage" class="textarea" formControlName="welcomeMessage" rows="3"></textarea>
              </div>
              <div class="field">
                <span class="field-label">Availability</span>
                <label class="checkbox"><input type="checkbox" formControlName="enabled" /> Enabled</label>
              </div>
              <div class="field">
                <label for="businessHours">Business hours</label>
                <input id="businessHours" class="input" formControlName="businessHours" placeholder="Mon-Fri 08:00-18:00" />
              </div>
              <div class="field">
                <label for="supportedLanguages">Supported languages</label>
                <input id="supportedLanguages" class="input" formControlName="supportedLanguages" placeholder="en, ar" />
                <span class="hint">Comma-separated language codes.</span>
              </div>
            </div>
          </app-card>

          <app-card title="Model">
            <div class="form-grid">
              <div class="field">
                <label for="llmProvider">LLM provider</label>
                <input id="llmProvider" class="input" formControlName="llmProvider" required />
              </div>
              <div class="field">
                <label for="model">Model</label>
                <input id="model" class="input" formControlName="model" required />
              </div>
              <div class="field">
                <label for="temperature">Temperature</label>
                <input id="temperature" class="input" type="number" step="0.1" min="0" max="2" formControlName="temperature" />
                <span class="hint">0 – 2. Lower is more deterministic.</span>
              </div>
              <div class="field">
                <label for="maxIterations">Max tool iterations</label>
                <input id="maxIterations" class="input" type="number" min="1" formControlName="maxIterations" />
              </div>
              <div class="field">
                <label for="maxTokensPerTurn">Max tokens per turn</label>
                <input id="maxTokensPerTurn" class="input" type="number" min="1" formControlName="maxTokensPerTurn" />
              </div>
              <div class="field">
                <label for="sessionTimeoutMinutes">Session timeout (minutes)</label>
                <input id="sessionTimeoutMinutes" class="input" type="number" min="1" formControlName="sessionTimeoutMinutes" />
              </div>
            </div>
          </app-card>

          <app-card title="Workflow & safety">
            <div class="form-grid">
              <div class="field full">
                <label for="requiredFields">Required fields</label>
                <input id="requiredFields" class="input" formControlName="requiredFields" placeholder="patient, provider, slot, reason" />
                <span class="hint">Comma-separated. Information that must be collected before a transaction.</span>
              </div>
              <div class="field full">
                <label for="escalationKeywords">Escalation keywords</label>
                <input id="escalationKeywords" class="input" formControlName="escalationKeywords" placeholder="human, agent" />
                <span class="hint">Comma-separated. Messages containing these trigger a human handover.</span>
              </div>
              <div class="field">
                <span class="field-label">Confirmation</span>
                <label class="checkbox"><input type="checkbox" formControlName="allowTextConfirmation" /> Allow text confirmation ("yes")</label>
              </div>
              <div class="field">
                <span class="field-label">Knowledge</span>
                <label class="checkbox"><input type="checkbox" formControlName="knowledgeEnabled" /> Knowledge base (RAG) enabled</label>
              </div>
            </div>
          </app-card>

          <div class="actions end sticky">
            <button appButton type="button" variant="secondary" (click)="reset()" [disabled]="saving() || form.pristine">Discard changes</button>
            <button appButton type="submit" variant="primary" [loading]="saving()" [disabled]="saving() || form.invalid || form.pristine">Save changes</button>
          </div>
        </form>
      }
    </div>
  `,
  styles: `
    .conflict { margin-bottom: 16px; align-items: center; }
    .conflict p { color: var(--color-text); margin-top: 2px; }
    .sticky {
      position: sticky; bottom: 0; padding: 12px 0; background: linear-gradient(transparent, var(--color-bg) 30%);
    }
  `,
})
export class AgentDetailComponent {
  private readonly api = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder).nonNullable;

  /** Route param (component input binding). */
  readonly key = input.required<string>();

  protected readonly agent = signal<AgentConfig | null>(null);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly conflict = signal(false);

  protected readonly form = this.fb.group({
    name: ['', Validators.required],
    description: [''],
    agentType: ['', Validators.required],
    enabled: [true],
    llmProvider: ['', Validators.required],
    model: ['', Validators.required],
    temperature: [0.2, [Validators.required, Validators.min(0), Validators.max(2)]],
    maxIterations: [6, [Validators.required, Validators.min(1)]],
    maxTokensPerTurn: [12000, [Validators.required, Validators.min(1)]],
    sessionTimeoutMinutes: [30, [Validators.required, Validators.min(1)]],
    supportedLanguages: [''],
    businessHours: [''],
    allowTextConfirmation: [true],
    escalationKeywords: [''],
    welcomeMessage: [''],
    knowledgeEnabled: [false],
    requiredFields: [''],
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
      const agent = await firstValueFrom(this.api.getAgent(this.key()));
      this.agent.set(agent);
      this.conflict.set(false);
      this.patch(agent);
    } catch {
      /* handled globally */
    } finally {
      this.loading.set(false);
    }
  }

  protected reset(): void {
    const a = this.agent();
    if (a) this.patch(a);
  }

  async save(): Promise<void> {
    const current = this.agent();
    if (!current || this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const body: AgentConfigUpdate = {
      name: v.name.trim(),
      description: v.description,
      agentType: v.agentType.trim(),
      enabled: v.enabled,
      llmProvider: v.llmProvider.trim(),
      model: v.model.trim(),
      temperature: Number(v.temperature),
      maxIterations: Number(v.maxIterations),
      maxTokensPerTurn: Number(v.maxTokensPerTurn),
      sessionTimeoutMinutes: Number(v.sessionTimeoutMinutes),
      supportedLanguages: toList(v.supportedLanguages),
      businessHours: v.businessHours,
      allowTextConfirmation: v.allowTextConfirmation,
      escalationKeywords: toList(v.escalationKeywords),
      welcomeMessage: v.welcomeMessage,
      knowledgeEnabled: v.knowledgeEnabled,
      requiredFields: toList(v.requiredFields),
      version: current.version,
    };
    this.saving.set(true);
    this.conflict.set(false);
    try {
      const updated = await firstValueFrom(this.api.updateAgent(current.key, body, silentErrors()));
      this.agent.set(updated);
      this.patch(updated);
      this.toast.success(`Saved ${updated.name} (version ${updated.version}).`, 'Agent updated');
    } catch (err) {
      if (err instanceof HttpErrorResponse && (err.status === 409 || err.status === 412)) {
        this.conflict.set(true);
      } else if (!(err instanceof HttpErrorResponse && err.status === 401)) {
        this.toast.error(errorMessage(err), 'Save failed');
      }
    } finally {
      this.saving.set(false);
    }
  }

  private patch(a: AgentConfig): void {
    this.form.reset({
      name: a.name,
      description: a.description ?? '',
      agentType: a.agentType,
      enabled: a.enabled,
      llmProvider: a.llmProvider,
      model: a.model,
      temperature: a.temperature,
      maxIterations: a.maxIterations,
      maxTokensPerTurn: a.maxTokensPerTurn,
      sessionTimeoutMinutes: a.sessionTimeoutMinutes,
      supportedLanguages: (a.supportedLanguages ?? []).join(', '),
      businessHours: a.businessHours ?? '',
      allowTextConfirmation: a.allowTextConfirmation,
      escalationKeywords: (a.escalationKeywords ?? []).join(', '),
      welcomeMessage: a.welcomeMessage ?? '',
      knowledgeEnabled: a.knowledgeEnabled,
      requiredFields: (a.requiredFields ?? []).join(', '),
    });
  }
}
