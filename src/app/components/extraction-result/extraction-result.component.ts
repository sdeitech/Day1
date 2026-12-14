import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ClassifiedField,
  ConsultationExtraction,
  ConsultationReviewState,
  DiagnosisCertainty,
  MedicationAction
} from '../../models/consultation.model';
import { JsonValidationService } from '../../services/json-validation.service';

/**
 * Displays extracted clinical information across all 8 medical sections,
 * separates Extracted / Inferred / Missing fields, enforces doctor confirmation
 * for inferred values, and handles final consultation approval.
 */
@Component({
  selector: 'app-extraction-result',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './extraction-result.component.html',
  styleUrl: './extraction-result.component.css'
})
export class ExtractionResultComponent {
  @Input({ required: true }) extraction!: ConsultationExtraction;
  @Input() missingRequiredFields: string[] = [];
  @Input() consultationDate = '';
  @Input({ required: true }) reviewState!: ConsultationReviewState;

  @Output() extractionChanged = new EventEmitter<ConsultationExtraction>();
  @Output() approvalChanged = new EventEmitter<ConsultationReviewState>();

  /** Tracks which extracted fields are temporarily unlocked for doctor correction. */
  editingFields: Record<string, boolean> = {};
  copiedJson = false;

  constructor(private readonly jsonValidationService: JsonValidationService) {}

  isEditing(fieldKey: string): boolean {
    return Boolean(this.editingFields[fieldKey]);
  }

  toggleEdit(fieldKey: string): void {
    this.editingFields[fieldKey] = !this.editingFields[fieldKey];
  }

  /**
   * Updates a string classified field when the doctor fills a missing field
   * or corrects an extracted/inferred field.
   */
  updateStringField(
    field: ClassifiedField<string>,
    newValue: string,
    fieldKey: string
  ): void {
    const trimmed = newValue.trim();
    if (!trimmed) {
      field.value = null;
      field.status = 'missing';
      field.source = null;
      field.confirmed = false;
      field.ambiguous = false;
      field.review_note = null;
    } else {
      field.value = trimmed;
      field.status = 'extracted';
      field.source = 'Entered / corrected by doctor during review';
      field.confirmed = true;
      field.ambiguous = false;
      field.review_note = null;
      this.editingFields[fieldKey] = false;
    }
    this.notifyExtractionChanged();
  }

  /**
   * Updates a numeric classified field (age, BP systolic/diastolic).
   */
  updateNumberField(
    field: ClassifiedField<number>,
    rawValue: string | number | null,
    fieldKey: string
  ): void {
    const text = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
    if (!text) {
      field.value = null;
      field.status = 'missing';
      field.source = null;
      field.confirmed = false;
      field.ambiguous = false;
      field.review_note = null;
    } else {
      const parsed = Number(text);
      if (Number.isFinite(parsed)) {
        field.value = parsed;
        field.status = 'extracted';
        field.source = 'Entered / corrected by doctor during review';
        field.confirmed = true;
        field.ambiguous = false;
        field.review_note = null;
        this.editingFields[fieldKey] = false;
      }
    }
    this.notifyExtractionChanged();
  }

  /**
   * Updates a medication action field (start / continue / stop).
   */
  updateMedicationAction(
    field: ClassifiedField<MedicationAction>,
    action: string,
    fieldKey: string
  ): void {
    if (action === 'start' || action === 'continue' || action === 'stop') {
      field.value = action;
      field.status = 'extracted';
      field.source = 'Confirmed by doctor during review';
      field.confirmed = true;
      this.editingFields[fieldKey] = false;
    } else {
      field.value = null;
      field.status = 'missing';
      field.source = null;
      field.confirmed = false;
    }
    this.notifyExtractionChanged();
  }

  /**
   * Doctor explicitly confirms an inferred field.
   */
  confirmInferredField(field: ClassifiedField<unknown>): void {
    field.confirmed = true;
    field.ambiguous = false;
    this.notifyExtractionChanged();
  }

  /**
   * Doctor confirms or sets an exact follow-up date.
   */
  confirmFollowUpDate(): void {
    this.extraction.follow_up_date.confirmed = true;
    this.extraction.follow_up_date.ambiguous = false;
    this.notifyExtractionChanged();
  }

  updateFollowUpActualDate(dateIso: string): void {
    const trimmed = dateIso.trim();
    if (!trimmed) {
      if (!this.extraction.follow_up_date.original_phrase) {
        this.extraction.follow_up_date.status = 'missing';
      }
      this.extraction.follow_up_date.actual_date = null;
      this.extraction.follow_up_date.confirmed = false;
    } else {
      this.extraction.follow_up_date.actual_date = trimmed;
      if (this.extraction.follow_up_date.status === 'missing') {
        this.extraction.follow_up_date.status = 'extracted';
        this.extraction.follow_up_date.source = 'Entered by doctor during review';
        this.extraction.follow_up_date.original_phrase = trimmed;
      }
      this.extraction.follow_up_date.confirmed = true;
      this.extraction.follow_up_date.ambiguous = false;
      this.editingFields['follow_up_date'] = false;
    }
    this.notifyExtractionChanged();
  }

  updateDiagnosisCertainty(index: number, certainty: DiagnosisCertainty): void {
    this.extraction.diagnosis[index].certainty = certainty;
    this.notifyExtractionChanged();
  }

  addBlankMedication(): void {
    this.extraction.medications.push({
      name: this.jsonValidationService.createMissingField<string>(),
      dose: this.jsonValidationService.createMissingField<string>(),
      frequency: this.jsonValidationService.createMissingField<string>(),
      action: {
        value: 'start',
        status: 'extracted',
        source: 'Added by doctor during review',
        confirmed: true
      }
    });
    this.notifyExtractionChanged();
  }

  addHistoryItem(value: string): void {
    const trimmed = value.trim();
    if (!trimmed) return;
    this.extraction.history.push({
      value: trimmed,
      status: 'extracted',
      source: 'Added by doctor during review',
      confirmed: true
    });
    this.notifyExtractionChanged();
  }

  addInvestigationItem(value: string): void {
    const trimmed = value.trim();
    if (!trimmed) return;
    this.extraction.investigations.push({
      value: trimmed,
      status: 'extracted',
      source: 'Added by doctor during review',
      confirmed: true
    });
    this.notifyExtractionChanged();
  }

  addDiagnosisItem(name: string, certainty: DiagnosisCertainty): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.extraction.diagnosis.push({
      name: {
        value: trimmed,
        status: 'extracted',
        source: 'Added by doctor during review',
        confirmed: true
      },
      certainty
    });
    this.notifyExtractionChanged();
  }

  /**
   * Counts inferred fields that still require explicit doctor confirmation.
   */
  getUnconfirmedInferredCount(): number {
    let count = 0;
    const check = (field: { status: string; confirmed?: boolean }): void => {
      if (field.status === 'inferred' && !field.confirmed) {
        count++;
      }
    };

    check(this.extraction.patient_name);
    check(this.extraction.patient_id);
    check(this.extraction.age);
    check(this.extraction.sex);
    check(this.extraction.chief_complaint);
    check(this.extraction.duration);
    check(this.extraction.vitals.bp_systolic);
    check(this.extraction.vitals.bp_diastolic);
    check(this.extraction.follow_up_date);

    this.extraction.history.forEach(check);
    this.extraction.investigations.forEach(check);
    this.extraction.diagnosis.forEach((d) => check(d.name));
    this.extraction.medications.forEach((m) => {
      check(m.name);
      check(m.dose);
      check(m.frequency);
      check(m.action);
    });

    return count;
  }

  approveConsultation(): void {
    if (this.getUnconfirmedInferredCount() > 0) {
      return;
    }
    this.approvalChanged.emit({
      ...this.reviewState,
      approved: true,
      approvedAt: new Date().toISOString()
    });
  }

  reopenForEditing(): void {
    this.approvalChanged.emit({
      ...this.reviewState,
      approved: false,
      approvedAt: null
    });
  }

  updateDoctorNotes(notes: string): void {
    this.approvalChanged.emit({
      ...this.reviewState,
      doctorNotes: notes
    });
  }

  getFormattedJson(): string {
    return JSON.stringify(this.extraction, null, 2);
  }

  copyJson(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(this.getFormattedJson()).then(() => {
        this.copiedJson = true;
        setTimeout(() => (this.copiedJson = false), 2000);
      });
    }
  }

  private notifyExtractionChanged(): void {
    const sync = this.jsonValidationService.synchronizeSummary(this.extraction);
    this.extraction.extraction_summary = sync.extraction_summary;
    this.missingRequiredFields = sync.missingRequiredFields;
    // Any edit invalidates prior approval so the doctor must re-approve
    if (this.reviewState.approved) {
      this.reopenForEditing();
    }
    this.extractionChanged.emit({ ...this.extraction });
  }
}
