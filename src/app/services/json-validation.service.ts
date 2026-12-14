import { Injectable } from '@angular/core';
import {
  ConsultationExtraction,
  ExtractedField,
  ExtractionStatus,
  ValidationResult,
} from '../models/consultation.model';

/**
 * Validates the generated clinical JSON against schema and safety rules:
 * - Every field must use one of: extracted | inferred | missing.
 * - Missing fields must have null values.
 * - Date ranges must not auto-select an exact appointment date.
 * - Required fields and unconfirmed inferred values are surfaced for doctor review.
 */
@Injectable({
  providedIn: 'root',
})
export class JsonValidationService {
  private readonly validStatuses: ExtractionStatus[] = [
    'extracted',
    'inferred',
    'missing',
  ];

  validate(data: ConsultationExtraction): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!data || typeof data !== 'object') {
      return {
        isValid: false,
        errors: ['Extraction result is empty or not an object.'],
        warnings: [],
      };
    }

    this.validateField('patient_name', data.patient_name, errors);
    this.validateField('patient_id', data.patient_id, errors);
    this.validateField('age', data.age, errors);
    this.validateField('sex', data.sex, errors);
    this.validateField('chief_complaint', data.chief_complaint, errors);
    this.validateField('duration', data.duration, errors);

    if (data.age?.value !== null && data.age?.value !== undefined) {
      if (typeof data.age.value !== 'number' || data.age.value <= 0 || data.age.value > 130) {
        errors.push('Age must be a realistic positive number.');
      }
    }

    if (!data.vitals) {
      errors.push('Vitals object is missing.');
    } else {
      this.validateField('vitals.bp_systolic', data.vitals.bp_systolic, errors);
      this.validateField('vitals.bp_diastolic', data.vitals.bp_diastolic, errors);
    }

    // Validate follow-up date rules
    if (!data.follow_up_date) {
      errors.push('follow_up_date object is missing.');
    } else {
      if (!this.validStatuses.includes(data.follow_up_date.status)) {
        errors.push('follow_up_date has an invalid status.');
      }
      const isDateRange =
        data.follow_up_date.start_date !== null &&
        data.follow_up_date.end_date !== null &&
        data.follow_up_date.start_date !== data.follow_up_date.end_date;

      if (
        isDateRange &&
        data.follow_up_date.actual_date !== null &&
        !data.follow_up_date.confirmed
      ) {
        errors.push(
          'Exact appointment date must stay null when only an inferred date range is provided.'
        );
      }

      if (data.follow_up_date.status === 'inferred' && !data.follow_up_date.confirmed) {
        warnings.push('Follow-up date is inferred and waiting for doctor confirmation.');
      }
    }

    // Validate medications
    if (!Array.isArray(data.medications)) {
      errors.push('medications must be an array.');
    } else {
      data.medications.forEach((med, index) => {
        this.validateField(`medications[${index}].name`, med.name, errors);
        this.validateField(`medications[${index}].dose`, med.dose, errors);
        this.validateField(`medications[${index}].frequency`, med.frequency, errors);
        this.validateField(`medications[${index}].action`, med.action, errors);

        if (med.name?.status === 'missing') {
          warnings.push(`Medication #${index + 1} is missing the medication name.`);
        }
        if (med.dose?.status === 'missing') {
          warnings.push(`Medication #${index + 1} is missing the dose.`);
        }
        if (med.frequency?.status === 'missing') {
          warnings.push(`Medication #${index + 1} is missing the frequency.`);
        }
      });
    }

    // Validate diagnosis certainty
    if (Array.isArray(data.diagnosis)) {
      data.diagnosis.forEach((diag, index) => {
        if (diag.certainty !== 'suspected' && diag.certainty !== 'confirmed') {
          errors.push(`diagnosis[${index}] must specify "suspected" or "confirmed".`);
        } else if (diag.certainty === 'suspected' && !diag.confirmed) {
          warnings.push(`Suspected diagnosis "${diag.name}" requires doctor review.`);
        }
      });
    }

    if (!data.extraction_summary) {
      errors.push('extraction_summary is missing.');
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
    };
  }

  private validateField<T>(
    fieldName: string,
    field: ExtractedField<T> | undefined,
    errors: string[]
  ): void {
    if (!field) {
      errors.push(`Field "${fieldName}" is missing from JSON output.`);
      return;
    }

    if (!this.validStatuses.includes(field.status)) {
      errors.push(`Field "${fieldName}" has invalid status "${field.status}".`);
      return;
    }

    if (field.status === 'missing' && field.value !== null) {
      errors.push(`Field "${fieldName}" is marked "missing" so its value must be null.`);
    }

    if (field.status === 'extracted' && (field.value === null || field.value === '')) {
      errors.push(`Field "${fieldName}" is marked "extracted" but has no value.`);
    }
  }
}
