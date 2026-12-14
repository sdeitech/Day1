import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Store } from '@ngrx/store';
import { ToastrService } from 'ngx-toastr';
import { IntakeApiService, IntakeContext } from './intake-api.service';
import { StorageService } from './storage.service';
import { Mode, UseCaseDef, UseCaseId } from '../models/config.interface';
import { DocField, Evidence, InputItem, InputSource, IntakeDocument, IntakeRecord, Issue, SavedRecord, Segment, Source, Suggestion, Turn, Validation } from '../models/intake.interface';
import { getPath, isUnder, setPath } from '../utils/path.util';
import { selectConfig } from '../../state-store/intake.selectors';
import { IntakeActions } from '../../state-store/intake.actions';
import { environment } from '../../../environments/environment';

/** What's kept in the browser so a refresh never loses work. */
interface Draft {
  useCase: UseCaseId | null;
  record: IntakeRecord | null;
  evidence: Evidence[];
  validation: Validation | null;
  turns: Turn[];
  savedId: string | null;
  dirty: boolean;
  edited: string[];
  notes: string[];
  document: IntakeDocument | null;
}

const EMPTY: Draft = { useCase: null, record: null, evidence: [], validation: null, turns: [], savedId: null, dirty: false, edited: [], notes: [], document: null };
const severity = { error: 3, missing: 2, warning: 1 } as const;
const uid = () => Math.random().toString(36).slice(2, 10);

/** The current intake: the conversation with the agent and the record it is building. */
@Injectable({ providedIn: 'root' })
export class IntakeService {
  private readonly api = inject(IntakeApiService);
  private readonly storage = inject(StorageService);
  private readonly store = inject(Store);
  private readonly toastr = inject(ToastrService);

  private readonly config = this.store.selectSignal(selectConfig);
  private readonly draft = { ...EMPTY, ...this.storage.get<Partial<Draft>>('draft', EMPTY) };

  /** The form chosen in the header for the next new intake ("auto" = let the agent decide). */
  readonly mode = signal<Mode>(this.storage.get<Mode>('mode', 'auto'));
  readonly useCase = signal<UseCaseId | null>(this.draft.useCase);
  readonly record = signal<IntakeRecord | null>(this.draft.record);
  readonly evidence = signal<Evidence[]>(this.draft.evidence);
  readonly validation = signal<Validation | null>(this.draft.validation);
  readonly turns = signal<Turn[]>(this.draft.turns);
  readonly savedId = signal<string | null>(this.draft.savedId);
  /** Changed since the last save. */
  readonly dirty = signal(this.draft.dirty);
  /** Fields the person typed in themselves. */
  readonly edited = signal<Set<string>>(new Set(this.draft.edited));
  /** Agent notes for this record (all turns). */
  readonly notes = signal<string[]>(this.draft.notes);
  /** The structured output with sources, as built by the backend. */
  readonly document = signal<IntakeDocument | null>(this.draft.document);
  /** A source span to highlight in the conversation (set while hovering a quote). */
  readonly highlight = signal<Source | null>(null);
  /** Fields changed by the latest agent turn (briefly highlighted). */
  readonly justChanged = signal<Set<string>>(new Set());

  readonly busy = signal(false);
  /** Which step the agent is on while busy (an estimate: the backend answers in one go). */
  readonly phase = signal<'detect' | 'extract' | 'validate' | null>(null);
  readonly saving = signal(false);

  readonly def = computed<UseCaseDef | null>(() => this.config()?.useCases.find((u) => u.id === this.useCase()) ?? null);
  readonly hasRecord = computed(() => !!this.record());

  /** Most severe issue per field path. */
  readonly issueAt = computed(() => {
    const map = new Map<string, Issue>();
    for (const i of this.validation()?.issues ?? []) {
      const cur = map.get(i.field);
      if (!cur || severity[i.level] > severity[cur.level]) map.set(i.field, i);
    }
    return map;
  });
  readonly evidenceAt = computed(() => new Map(this.evidence().map((e) => [e.field, e])));
  /** Provenance per path from the structured document: every leaf value, list item and table row. */
  readonly provenanceAt = computed(() => {
    const map = new Map<string, Evidence>();
    const add = (path: string, status: string, source: Source | null, reasoning: string | null) => {
      if (source) map.set(path, { field: path, quote: source.text, inferred: status === 'inferred', reasoning: reasoning ?? '', source });
    };
    const walk = (f: DocField) => {
      add(f.path, f.status, f.source, f.reasoning);
      f.fields?.forEach(walk);
      f.items?.forEach((it) => {
        add(it.path, it.status, it.source, null);
        it.fields?.forEach(walk);
      });
    };
    this.document()?.fields.forEach(walk);
    return map;
  });
  readonly suggestionAt = computed(() => new Map<string, Suggestion>((this.validation()?.suggestions ?? []).map((s) => [s.field, s])));
  readonly counts = computed(() => {
    const issues = this.validation()?.issues ?? [];
    return {
      missing: issues.filter((i) => i.level === 'missing').length,
      errors: issues.filter((i) => i.level === 'error').length,
      warnings: issues.filter((i) => i.level === 'warning').length,
    };
  });
  /** Everything the person said for this record, in order: source spans point into these. */
  readonly inputs = computed<InputItem[]>(() =>
    this.turns()
      .filter((t) => t.role === 'user')
      .map((t) => ({ text: t.text, source: t.source ?? 'typed', ...(t.segments?.length ? { segments: t.segments } : {}) })),
  );
  /** Index of each user turn among the inputs (for highlighting spans). */
  readonly inputIndex = computed(() => {
    const map = new Map<string, number>();
    this.turns()
      .filter((t) => t.role === 'user')
      .forEach((t, i) => map.set(t.id, i));
    return map;
  });

  private context(): IntakeContext {
    return { inputs: this.inputs(), evidence: this.evidence(), edited: [...this.edited()], notes: this.notes() };
  }

  private validateTimer?: ReturnType<typeof setTimeout>;
  private phaseTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => this.storage.set('mode', this.mode()));
    effect(() => {
      const draft: Draft = {
        useCase: this.useCase(),
        record: this.record(),
        evidence: this.evidence(),
        validation: this.validation(),
        turns: this.turns().slice(-60),
        savedId: this.savedId(),
        dirty: this.dirty(),
        edited: [...this.edited()],
        notes: this.notes(),
        document: this.document(),
      };
      untracked(() => this.storage.set('draft', draft));
    });
  }

  // ---------- Talking to the agent ----------
  async send(text: string, source: InputSource, segments: Segment[] = []): Promise<void> {
    if (!text.trim() || this.busy()) return;
    // The text is kept exactly as sent, so character spans from the backend line up with it.
    this.turns.update((t) => [...t, { id: uid(), role: 'user', text, source, at: Date.now(), ...(segments.length ? { segments } : {}) }]);
    await this.run(text);
  }

  /** Sends a failed message again. */
  async retry(turn: Turn): Promise<void> {
    if (!turn.retryText || this.busy()) return;
    this.turns.update((t) => t.filter((x) => x.id !== turn.id));
    await this.run(turn.retryText);
  }

  private async run(text: string): Promise<void> {
    this.busy.set(true);
    this.phase.set(this.record() ? 'extract' : 'detect');
    this.phaseTimer = setTimeout(() => this.phase.set('extract'), 900);
    const current = this.record() && this.useCase() ? { useCase: this.useCase()!, record: this.record()! } : null;
    try {
      const res = await this.api.extract(current ? current.useCase : this.mode(), current, this.context());
      this.phase.set('validate');
      const sameRecord = current?.useCase === res.useCase;
      this.useCase.set(res.useCase);
      this.record.set(res.record);
      this.validation.set(res.validation);
      this.evidence.set(res.evidence); // merged and located by the backend
      this.edited.set(new Set(res.edited));
      this.document.set(res.document);
      this.notes.set(res.document.notes);
      if (!sameRecord) this.savedId.set(null);
      this.dirty.set(true);
      this.flash(res.changed);
      this.turns.update((t) => [
        ...t,
        { id: uid(), role: 'agent', text: res.message, at: Date.now(), steps: res.steps, notes: res.notes, ms: res.ms },
      ]);
    } catch (e) {
      const message =
        e instanceof HttpErrorResponse
          ? e.status === 0
            ? "Can't reach the app. Is `npm start` still running in the Day2 folder?"
            : ((e.error as { error?: string } | null)?.error ?? `Something went wrong (${e.status}).`)
          : 'Something went wrong. Try again.';
      this.turns.update((t) => [...t, { id: uid(), role: 'agent', text: message, at: Date.now(), error: true, retryText: text }]);
    } finally {
      clearTimeout(this.phaseTimer);
      this.busy.set(false);
      this.phase.set(null);
    }
  }

  private flash(paths: string[]): void {
    this.justChanged.set(new Set(paths));
    setTimeout(() => this.justChanged.set(new Set()), 2600);
  }

  // ---------- Editing by hand ----------
  setValue(path: string, value: unknown): void {
    const rec = this.record();
    if (!rec) return;
    this.record.set(setPath(rec, path, value));
    this.edited.update((s) => new Set(s).add(path.replace(/\[\d+\].*$/, '')));
    this.evidence.update((list) => list.filter((e) => !isUnder(e.field, path))); // the person's value replaces the quote
    this.dirty.set(true);
    this.scheduleValidate();
  }

  applySuggestion(s: Suggestion): void {
    this.setValue(s.field, s.value);
  }

  /** Starts a blank record of a given form, to fill in by hand or by talking. */
  startBlank(useCase: UseCaseId): void {
    this.reset();
    this.useCase.set(useCase);
    this.record.set({});
    this.scheduleValidate(0);
  }

  private scheduleValidate(delay = environment.validateDebounceMs): void {
    clearTimeout(this.validateTimer);
    this.validateTimer = setTimeout(async () => {
      const uc = this.useCase();
      const rec = this.record();
      if (!uc || !rec) return;
      try {
        const res = await this.api.validate(uc, rec, this.context());
        if (this.record() !== rec) return; // edited again meanwhile; the next check will follow
        if (Object.keys(rec).length === 0) this.record.set(res.record); // blank form: take the full empty shape
        this.validation.set(res.validation);
        this.document.set(res.document);
      } catch {
        /* offline: the next edit retries */
      }
    }, delay);
  }

  valueAt(path: string): unknown {
    return getPath(this.record(), path);
  }

  // ---------- Records ----------
  async save(): Promise<void> {
    const uc = this.useCase();
    const rec = this.record();
    if (!uc || !rec || this.saving()) return;
    this.saving.set(true);
    try {
      const saved = await this.api.save({ id: this.savedId(), useCase: uc, record: rec, ...this.context() });
      this.store.dispatch(IntakeActions.recordSaved({ record: saved }));
      const wasNew = !this.savedId();
      this.savedId.set(saved.id);
      this.dirty.set(false);
      this.toastr.success(
        saved.complete ? (wasNew ? 'Record saved.' : 'Record updated.') : 'Saved as a draft. Some required details are still missing.',
      );
    } catch {
      /* the interceptor showed the reason */
    } finally {
      this.saving.set(false);
    }
  }

  open(saved: SavedRecord): void {
    this.reset();
    this.useCase.set(saved.useCase);
    this.record.set(saved.record);
    this.savedId.set(saved.id);
    this.evidence.set(saved.evidence ?? []);
    this.edited.set(new Set(saved.edited ?? []));
    this.notes.set(saved.notes ?? []);
    this.document.set(saved.document ?? null);
    this.turns.set(
      (saved.inputs ?? []).map((i) => ({ id: uid(), role: 'user' as const, text: i.text, source: i.source, segments: i.segments, at: Date.parse(saved.created_at) })),
    );
    this.dirty.set(false);
    this.scheduleValidate(0);
  }

  /** Clears the current intake (asks first if there are unsaved changes). */
  newIntake(force = false): boolean {
    if (!force && this.dirty() && this.record() && !confirm('Discard the unsaved changes to this record?')) return false;
    this.reset();
    return true;
  }

  private reset(): void {
    clearTimeout(this.validateTimer);
    this.useCase.set(null);
    this.record.set(null);
    this.evidence.set([]);
    this.validation.set(null);
    this.turns.set([]);
    this.savedId.set(null);
    this.dirty.set(false);
    this.edited.set(new Set());
    this.notes.set([]);
    this.document.set(null);
    this.highlight.set(null);
    this.justChanged.set(new Set());
  }

  // ---------- Export ----------
  /** "full" = the structured document with statuses and sources; "record" = plain values only. */
  json(kind: 'full' | 'record' = 'full'): string {
    const doc = this.document();
    return JSON.stringify(kind === 'full' && doc ? doc : { use_case: this.useCase(), ...this.record() }, null, 2);
  }

  async copyJson(kind: 'full' | 'record' = 'full'): Promise<void> {
    await navigator.clipboard.writeText(this.json(kind));
    this.toastr.success(kind === 'full' ? 'Full JSON (with sources) copied.' : 'Record JSON copied.');
  }

  downloadJson(kind: 'full' | 'record' = 'full'): void {
    const def = this.def();
    const name = String(this.record()?.[def?.titleField ?? ''] ?? 'record')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const url = URL.createObjectURL(new Blob([this.json(kind)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${this.useCase()}-${name || 'record'}${kind === 'full' ? '-with-sources' : ''}.json` });
    a.click();
    URL.revokeObjectURL(url);
  }
}
