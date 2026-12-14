import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AgentPanelComponent } from './agent-panel.component';
import { DynamicFormComponent } from './dynamic-form.component';
import { fieldId } from './form-logic';
import { FormSession } from './form-session';
import { SCENARIOS, ScenarioDef, scenarioDef } from './form-schemas';
import { FormsService } from './forms.service';
import { Scenario } from './forms.models';
import { SpeechService } from './speech.service';
import { VoiceInputComponent } from './voice-input.component';

@Component({
  selector: 'app-voice-forms-page',
  imports: [VoiceInputComponent, DynamicFormComponent, AgentPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './voice-forms.page.html',
  styleUrl: './voice-forms.page.scss',
})
export class VoiceFormsPage {
  private readonly service = inject(FormsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly speech = inject(SpeechService);

  protected readonly scenarios: readonly ScenarioDef[] = SCENARIOS;
  protected readonly announcement = signal('');
  protected readonly panelOpen = signal(typeof window === 'undefined' || window.innerWidth >= 960);
  protected readonly agentWide = signal(false);
  protected readonly readAloud = signal(false);
  protected readonly copied = signal(false);
  protected readonly active = signal<Scenario>('CLINICAL');

  private readonly sessions: Record<Scenario, FormSession>;
  protected readonly session = computed(() => this.sessions[this.active()]);
  protected readonly def = computed(() => scenarioDef(this.active()));

  constructor() {
    const announce = (m: string): void => this.announcement.set(m);
    this.sessions = {
      CLINICAL: new FormSession(scenarioDef('CLINICAL'), this.service, announce),
      LOGISTICS: new FormSession(scenarioDef('LOGISTICS'), this.service, announce),
    };
    inject(DestroyRef).onDestroy(() => {
      Object.values(this.sessions).forEach((s) => s.destroy());
      this.speech.cancelSpeech();
    });

    // Read the agent's next question aloud when enabled.
    effect(() => {
      const q = this.session().nextQuestion();
      if (untracked(this.readAloud) && q) this.speech.speak(q);
    });
  }

  protected selectTab(id: Scenario): void {
    this.active.set(id);
    this.announcement.set(`${scenarioDef(id).label} form selected.`);
  }

  protected tabKey(e: KeyboardEvent): void {
    const i = this.scenarios.findIndex((s) => s.id === this.active());
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? this.scenarios.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = this.scenarios[(n + this.scenarios.length) % this.scenarios.length];
    this.selectTab(next.id);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(`#vf-tab-${next.id}`)?.focus());
  }

  protected toggleReadAloud(e: Event): void {
    const on = (e.target as HTMLInputElement).checked;
    this.readAloud.set(on);
    if (!on) this.speech.cancelSpeech();
  }

  protected focusField(path: string): void {
    document.getElementById(fieldId(path))?.focus();
  }

  protected submit(): void {
    const s = this.session();
    if (s.trySubmit()) {
      this.announcement.set('Form is valid. The final JSON is shown below. Nothing has been saved.');
      setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('#vf-result')?.focus(), 0);
      return;
    }
    this.announcement.set('The form has errors. Please fix the highlighted fields.');
    // Wait for the error state to render, then focus the first invalid control (or first missing field).
    setTimeout(() => {
      const bad = this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (bad) bad.focus();
      else if (s.completion().missing[0]) this.focusField(s.completion().missing[0].path);
    }, 0);
  }

  protected async copy(json: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(json);
      this.copied.set(true);
      this.announcement.set('JSON copied to clipboard.');
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.announcement.set('Could not copy automatically. Select the JSON and copy it manually.');
    }
  }

  protected reset(): void {
    this.session().reset();
    this.announcement.set('Form reset.');
  }
}
