import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { AbstractControl, FormArray, FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ChipListComponent } from './chip-list.component';
import { OriginBadgeComponent } from './origin-badge.component';
import { fieldId } from './form-logic';
import { FormSession } from './form-session';
import { FieldDef, GROUP_MESSAGES, MEDICATION_FIELDS, createMedicationGroup, errorMessages } from './form-schemas';

/** Renders a scenario's reactive form from its schema definition. */
@Component({
  selector: 'app-dynamic-form',
  imports: [ReactiveFormsModule, NgTemplateOutlet, ChipListComponent, OriginBadgeComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  templateUrl: './dynamic-form.component.html',
  styleUrl: './dynamic-form.component.scss',
})
export class DynamicFormComponent {
  readonly session = input.required<FormSession>();
  readonly submitForm = output<void>();
  readonly resetForm = output<void>();

  protected readonly medFields = MEDICATION_FIELDS;
  protected readonly id = fieldId;

  protected ctl(path: string): AbstractControl {
    return this.session().form.get(path) as AbstractControl;
  }
  protected fc(c: AbstractControl): FormControl {
    return c as FormControl;
  }
  protected chipCtl(path: string): FormControl<string[]> {
    return this.ctl(path) as FormControl<string[]>;
  }
  protected meds(): FormArray<FormGroup> {
    return this.session().form.get('medications') as FormArray<FormGroup>;
  }

  protected inputType(f: FieldDef): string {
    return f.kind === 'text' ? 'text' : f.kind;
  }

  protected flashClass(path: string): string {
    const s = this.session();
    return s.flashed().has(path) ? (s.flashParity() === 0 ? 'flash-a' : 'flash-b') : '';
  }

  protected messages(f: FieldDef, c: AbstractControl, path: string): string[] {
    const s = this.session();
    const local = c.invalid && (c.touched || c.dirty) ? errorMessages(f, c.errors) : [];
    return [...local, ...s.issuesFor(path).map((i) => i.message)];
  }

  protected groupError(groupPath: string): string | null {
    const g = this.session().form.get(groupPath);
    if (!g || !g.errors || !(g.touched || g.dirty)) return null;
    const key = Object.keys(g.errors)[0];
    return GROUP_MESSAGES[key] ?? 'These values are not consistent.';
  }

  protected evidence(path: string): string | null {
    const s = this.session();
    return s.activeField() === path ? (s.provenance()[path]?.quote ?? s.evidence()[path]?.quote ?? null) : null;
  }

  protected toggle(path: string): void {
    const c = this.ctl(path);
    c.setValue(c.value !== true);
    c.markAsDirty();
    c.markAsTouched();
    this.session().markEdited(path);
  }

  protected switchText(v: unknown): string {
    return v === true ? 'Yes' : v === false ? 'No' : 'Not set';
  }

  protected addMedication(): void {
    this.meds().push(createMedicationGroup());
    this.session().result.set(null);
  }

  protected removeMedication(i: number): void {
    this.meds().removeAt(i);
    this.session().forgetMedicationState(i);
  }

  protected onEdit(e: Event): void {
    const t = e.target as HTMLElement | null;
    if (!t || t.closest('app-chip-list')) return;
    const path = t.closest<HTMLElement>('[data-path]')?.dataset['path'];
    if (path) this.session().markEdited(path);
  }

  protected onFocus(e: Event): void {
    const path = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-path]')?.dataset['path'];
    if (path) this.session().activeField.set(path);
  }

  protected setActive(path: string | null): void {
    const s = this.session();
    if (path !== null) s.activeField.set(path);
    else s.activeField.set(null);
  }
}
