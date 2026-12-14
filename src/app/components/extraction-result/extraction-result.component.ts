import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ConsultationExtraction,
  ConsultationReviewState,
  ExtractedField,
  MedicationAction,
  ValidationResult,
} from '../../models/consultation.model';

type ScalarFieldKey =
  | 'patient_name'
  | 'patient_id'
  | 'age'
  | 'sex'
  | 'chief_complaint'
  | 'duration';

/**
 * Displays the extracted JSON separated into Extracted, Inferred, and Missing
 * categories, and lets the doctor review, edit, confirm, and approve the consultation.
 */
@Component({
  selector: 'app-extraction-result',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './extraction-result.component.html',
  styleUrl: './extraction-result.component.css',
})
export class ExtractionResultComponent {
  @Input({ required: true }) extraction!: ConsultationExtraction;
  @Input() validation: ValidationResult | null = null;
  @Input({ required: true }) reviewState!: ConsultationReviewState;

  @Output() extractionChange = new EventEmitter<ConsultationExtraction>();
  @Output() approveConsultation = new EventEmitter<void>();

  // Tracks which extracted fields the doctor explicitly unlocked for editing.
  editableExtractedFields = new Set<string>();

  toggleEditExtracted(fieldKey: string): void {
    if (this.editableExtractedFields.has(fieldKey)) {
      this.editableExtractedFields.delete(fieldKey);
    } else {
      this.editableExtractedFields.add(fieldKey);
    }
  }

  isFieldEditable(fieldKey: string, status: string): boolean {
    if (status === 'missing') {
      return true;
    }
    return this.editableExtractedFields.has(fieldKey);
  }

  updateScalarValue(fieldKey: ScalarFieldKey, rawValue: string | number | null): void {
    const field = this.extraction[fieldKey] as ExtractedField<string | number>;
    const trimmed =
      typeof rawValue === 'string' ? rawValue.trim() : rawValue;

    if (trimmed === '' || trimmed === null || trimmed === undefined) {
      field.value = null;
      field.status = 'missing';
      field.source = null;
      field.confirmed = false;
    } else {
      field.value = fieldKey === 'age' ? Number(trimmed) : String(trimmed);
      field.status = 'extracted';
      field.source = 'Edited/entered by doctor during review';
      field.confirmed = true;
    }

    this.emitUpdatedExtraction();
  }

  updateVitalValue(vitalKey: 'bp_systolic' | 'bp_diastolic', rawValue: string | number | null): void {
    const field = this.extraction.vitals[vitalKey];
    if (rawValue === '' || rawValue === null || rawValue === undefined) {
      field.value = null;
      field.status = 'missing';
      field.source = null;
    } else {
      const parsed = Number(rawValue);
      if (!Number.isNaN(parsed)) {
        field.value = parsed;
        field.status = 'extracted';
        field.source = 'Entered/edited by doctor during review';
        field.confirmed = true;
      }
    }
    this.emitUpdatedExtraction();
  }

  updateMedicationField(
    index: number,
    prop: 'name' | 'dose' | 'frequency' | 'action',
    rawValue: string
  ): void {
    const med = this.extraction.medications[index];
    if (!med) return;

    const trimmed = rawValue.trim();
    if (!trimmed) {
      med[prop].value = null;
      med[prop].status = 'missing';
      med[prop].source = null;
    } else {
      if (prop === 'action') {
        med.action.value = trimmed as MedicationAction;
      } else {
        med[prop].value = trimmed;
      }
      med[prop].status = 'extracted';
      med[prop].source = 'Entered/edited by doctor during review';
      med[prop].confirmed = true;
      med[prop].needs_review = false;
    }

    this.emitUpdatedExtraction();
  }

  confirmFollowUpDate(): void {
    const followUp = this.extraction.follow_up_date;
    // Only lock in actual_date if a single date was selected or inferred range narrowed by doctor.
    if (!followUp.actual_date && followUp.start_date && followUp.start_date === followUp.end_date) {
      followUp.actual_date = followUp.start_date;
    }
    followUp.confirmed = true;
    followUp.needs_review = false;
    this.emitUpdatedExtraction();
  }

  updateActualFollowUpDate(dateValue: string): void {
    const followUp = this.extraction.follow_up_date;
    followUp.actual_date = dateValue ? dateValue : null;
    if (followUp.actual_date) {
      followUp.confirmed = true;
      followUp.needs_review = false;
      if (followUp.status === 'missing') {
        followUp.status = 'extracted';
        followUp.source = 'Selected by doctor during review';
      }
    }
    this.emitUpdatedExtraction();
  }

  confirmDiagnosis(index: number): void {
    const item = this.extraction.diagnosis[index];
    if (!item) return;
    item.certainty = 'confirmed';
    item.confirmed = true;
    item.needs_review = false;
    this.emitUpdatedExtraction();
  }

  getMissingRequiredFields(): string[] {
    const missingRequired: string[] = [];
    if (this.extraction.patient_name.status === 'missing') missingRequired.push('Patient Name');
    if (this.extraction.patient_id.status === 'missing') missingRequired.push('Patient ID');
    if (this.extraction.age.status === 'missing') missingRequired.push('Age');
    if (this.extraction.sex.status === 'missing') missingRequired.push('Sex');
    if (this.extraction.chief_complaint.status === 'missing') {
      missingRequired.push('Chief Complaint');
    }
    if (this.extraction.duration.status === 'missing') missingRequired.push('Duration');

    this.extraction.medications.forEach((med, idx) => {
      if (med.name.status === 'missing') missingRequired.push(`Medication #${idx + 1} Name`);
      if (med.dose.status === 'missing') missingRequired.push(`Medication #${idx + 1} Dose`);
      if (med.frequency.status === 'missing') {
        missingRequired.push(`Medication #${idx + 1} Frequency`);
      }
    });

    return missingRequired;
  }

  getUnconfirmedInferredItems(): string[] {
    const pending: string[] = [];
    if (
      this.extraction.follow_up_date.status === 'inferred' &&
      !this.extraction.follow_up_date.confirmed
    ) {
      pending.push('Follow-up Date');
    }
    this.extraction.diagnosis.forEach((diag) => {
      if (diag.certainty === 'suspected' && !diag.confirmed) {
        pending.push(`Suspected Diagnosis: ${diag.name}`);
      }
    });
    return pending;
  }

  get formattedJson(): string {
    return JSON.stringify(this.extraction, null, 2);
  }

  onApproveClick(): void {
    this.approveConsultation.emit();
  }

  private emitUpdatedExtraction(): void {
    this.extractionChange.emit({ ...this.extraction });
  }
}
