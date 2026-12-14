import { FormGroup } from '@angular/forms';
import { Signal, WritableSignal, computed, signal } from '@angular/core';
import { Subscription, firstValueFrom } from 'rxjs';
import { Completion, applyPatch, cleanValues, computeCompletion, formatValue, getPath, pathLabel, toControlPath } from './form-logic';
import { ScenarioDef, buildForm, resetForm } from './form-schemas';
import { ExtractResponse, FormIssue, JsonObject, PipelineStep } from './forms.models';
import { Provenance, fallbackProvenance, markManual, mergeProvenance, normalizeProvenanceMap, reconcileProvenance, shiftRows } from './provenance';
import { FormsError, FormsService, mapFormsError } from './forms.service';

export interface DiffChip {
  path: string;
  label: string;
  value: string;
  /** The user had edited this field by hand before the agent set it. */
  overrode: boolean;
}

export interface Turn {
  id: number;
  at: Date;
  source: 'voice' | 'text';
  text: string;
  diff: DiffChip[];
  engine: 'llm' | 'rules';
  model: string | null;
  degraded: boolean;
  steps: PipelineStep[];
  patch: JsonObject;
}

export interface EvidenceEntry {
  quote: string;
  turnId: number;
}

export interface SessionError {
  kind: FormsError['kind'] | 'empty';
  message: string;
  retryable: boolean;
  transcript: string;
  source: 'voice' | 'text';
}

export const FLASH_MS = 2600;

/** State and orchestration for one scenario's form: extraction turns, patch application, edit tracking. */
export class FormSession {
  readonly form: FormGroup;
  private readonly formValue: WritableSignal<unknown>;
  readonly completion: Signal<Completion>;

  readonly turns = signal<Turn[]>([]);
  readonly last = signal<ExtractResponse | null>(null);
  readonly evidence = signal<Record<string, EvidenceEntry>>({});
  /** Origin of every filled field/list item/medication cell, merged across turns. */
  readonly provenance = signal<Record<string, Provenance>>({});
  readonly serverIssues = signal<FormIssue[]>([]);
  readonly nextQuestion = signal<string | null>(null);
  readonly pending = signal(0);
  readonly busy = computed(() => this.pending() > 0);
  readonly error = signal<SessionError | null>(null);
  readonly edited = signal<ReadonlySet<string>>(new Set());
  readonly flashed = signal<ReadonlySet<string>>(new Set());
  readonly flashParity = signal(0);
  readonly activeField = signal<string | null>(null);
  readonly result = signal<{ json: string; values: JsonObject } | null>(null);
  readonly unmatchedIssues = computed(() => this.serverIssues().filter((i) => !this.form.get(toControlPath(i.field))));

  private chain: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sub: Subscription;

  constructor(
    readonly def: ScenarioDef,
    private readonly service: FormsService,
    private readonly announce: (message: string) => void = () => undefined,
    private readonly timeZoneId: string | null = defaultTimeZone(),
  ) {
    this.form = buildForm(def);
    this.formValue = signal<unknown>(this.form.getRawValue());
    this.completion = computed(() => computeCompletion(def, this.formValue()));
    this.sub = this.form.valueChanges.subscribe(() => this.formValue.set(this.form.getRawValue()));
  }

  issuesFor(path: string): FormIssue[] {
    return this.serverIssues().filter((i) => toControlPath(i.field) === toControlPath(path));
  }

  /** Form values without empties, as sent to the agent (`current`) and shown as the final JSON. */
  currentValues(): JsonObject {
    return cleanValues(this.form.getRawValue());
  }

  /** Records a hand edit; the field is sent back in `current` and its stale server issue is dropped. */
  markEdited(path: string): void {
    const next = new Set(this.edited());
    next.add(path);
    this.edited.set(next);
    this.result.set(null);
    this.provenance.set(markManual(this.provenance(), this.def, this.form.getRawValue(), path));
    const cp = toControlPath(path);
    if (this.serverIssues().some((i) => toControlPath(i.field) === cp)) {
      this.serverIssues.set(this.serverIssues().filter((i) => toControlPath(i.field) !== cp));
    }
  }

  /** Row indices shift when a medication row is removed, so forget indexed edits/evidence for them. */
  forgetMedicationState(removedRow: number): void {
    this.provenance.set(shiftRows(this.provenance(), 'medications', removedRow));
    this.edited.set(new Set([...this.edited()].filter((p) => !p.startsWith('medications['))));
    this.evidence.set(Object.fromEntries(Object.entries(this.evidence()).filter(([p]) => !p.startsWith('medications['))));
    this.serverIssues.set(this.serverIssues().filter((i) => !i.field.startsWith('medications[')));
    this.result.set(null);
  }

  /** Queues an utterance; resolves true when it was extracted and applied. */
  submit(text: string, source: 'voice' | 'text' = 'text'): Promise<boolean> {
    const run = this.chain.then(() => this.run(text, source));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async run(text: string, source: 'voice' | 'text'): Promise<boolean> {
    const transcript = text.trim();
    if (!transcript) {
      this.error.set({ kind: 'empty', message: 'There is nothing to extract yet. Say or type something first.', retryable: false, transcript: '', source });
      this.announce('There is nothing to extract yet.');
      return false;
    }
    this.error.set(null);
    this.pending.update((n) => n + 1);
    try {
      const res = await firstValueFrom(
        this.service.extract({ scenario: this.def.id, transcript, current: this.currentValues(),
          timeZoneId: this.timeZoneId,
          turn: this.seq + 1,
          currentProvenance: this.provenance(),
        }),
      );
      this.apply(res, transcript, source);
      return true;
    } catch (e) {
      const fe = mapFormsError(e);
      this.error.set({ kind: fe.kind, message: fe.message, retryable: fe.retryable, transcript, source });
      this.announce(`Extraction failed. ${fe.message}`);
      return false;
    } finally {
      this.pending.update((n) => n - 1);
    }
  }

  private apply(res: ExtractResponse, transcript: string, source: 'voice' | 'text'): void {
    const editedBefore = this.edited();
    const changed = applyPatch(this.form, this.def, res.patch);
    const values = this.form.getRawValue();
    const id = ++this.seq;

    const diff: DiffChip[] = changed.map((p) => ({
      path: p,
      label: pathLabel(this.def, p),
      value: formatValue(getPath(values, p)),
      overrode: editedBefore.has(p),
    }));
    // Voice-set values are no longer "hand edits".
    if (changed.length) this.edited.set(new Set([...editedBefore].filter((p) => !changed.includes(p))));

    this.turns.update((t) => [
      ...t,
      { id, at: new Date(), source, text: transcript, diff, engine: res.engine, model: res.model, degraded: res.degraded, steps: res.steps, patch: res.patch },
    ]);
    this.last.set(res);
    this.serverIssues.set(res.issues);
    this.nextQuestion.set(res.nextQuestion);
    this.result.set(null);

    const ev = { ...this.evidence() };
    for (const [path, quote] of Object.entries(res.evidence)) {
      if (quote) ev[path] = { quote, turnId: id };
    }
    this.evidence.set(ev);
    const incoming = res.provenance
      ? normalizeProvenanceMap(res.provenance)
      : fallbackProvenance(transcript, res.evidence, values, this.def, changed, { turn: id, engine: res.engine, model: res.model });
    // Values the agent changed but did not explain must not keep a stale origin.
    const prev = Object.fromEntries(
      Object.entries(this.provenance()).filter(([p]) => p in incoming || !changed.some((c) => c === p || p.startsWith(c + '['))),
    );
    this.provenance.set(reconcileProvenance(mergeProvenance(prev, incoming), this.def, values, changed, id));
    this.flash(changed);

    const c = this.completion();
    const parts = [
      changed.length ? `${changed.length} field${changed.length === 1 ? '' : 's'} updated: ${diff.map((d) => d.label).join(', ')}.` : 'No fields changed.',
      `${c.filled} of ${c.total} required fields filled.`,
    ];
    if (res.degraded) parts.push('The AI model was unavailable, so the rules fallback was used.');
    if (res.issues.length) parts.push(`${res.issues.length} issue${res.issues.length === 1 ? '' : 's'} found.`);
    if (res.nextQuestion) parts.push(`Next question: ${res.nextQuestion}`);
    this.announce(parts.join(' '));
  }

  private flash(paths: string[]): void {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashParity.update((p) => 1 - p);
    this.flashed.set(new Set(paths));
    if (paths.length) this.flashTimer = setTimeout(() => this.flashed.set(new Set()), FLASH_MS);
  }

  /** Marks all controls touched; returns the final JSON when valid, otherwise null. */
  trySubmit(): JsonObject | null {
    this.form.markAllAsTouched();
    this.form.updateValueAndValidity();
    if (this.form.invalid) {
      this.result.set(null);
      return null;
    }
    const values = this.currentValues();
    this.result.set({ json: JSON.stringify(values, null, 2), values });
    return values;
  }

  reset(): void {
    resetForm(this.form);
    this.turns.set([]);
    this.last.set(null);
    this.evidence.set({});
    this.provenance.set({});
    this.serverIssues.set([]);
    this.nextQuestion.set(null);
    this.error.set(null);
    this.edited.set(new Set());
    this.flashed.set(new Set());
    this.activeField.set(null);
    this.result.set(null);
    this.formValue.set(this.form.getRawValue());
  }

  destroy(): void {
    this.sub.unsubscribe();
    if (this.flashTimer) clearTimeout(this.flashTimer);
  }
}

export function defaultTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}
