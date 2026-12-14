import { Injectable } from '@angular/core';
import {
  ClassifiedField,
  ConsultationExtraction,
  DiagnosisCertainty,
  DiagnosisItem,
  ExtractionSummary,
  FieldStatus,
  FollowUpDateField,
  MedicationAction,
  MedicationItem,
  ValidationResult
} from '../models/consultation.model';
import { DateInferenceService } from './date-inference.service';

/**
 * Parses, validates, and normalizes AI extraction responses into strict
 * ConsultationExtraction JSON. Ensures all classifications are valid,
 * inferred fields remain unconfirmed until doctor review, and extraction_summary
 * stays synchronized with every field.
 */
@Injectable({
  providedIn: 'root'
})
export class JsonValidationService {
  private readonly validStatuses: ReadonlySet<FieldStatus> = new Set([
    'extracted',
    'inferred',
    'missing'
  ]);

  private readonly validMedicationActions: ReadonlySet<MedicationAction> = new Set([
    'start',
    'continue',
    'stop'
  ]);

  constructor(private readonly dateInferenceService: DateInferenceService) {}

  /**
   * Parses a raw AI response (JSON string or object), validates its schema,
   * enforces deterministic date rules, and returns a normalized ValidationResult.
   */
  validateAndNormalize(
    rawInput: unknown,
    consultationDateIso: string
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    let parsed: Record<string, unknown> | null = null;

    if (typeof rawInput === 'string') {
      const cleanedJson = this.stripMarkdownCodeFence(rawInput);
      try {
        const candidate = JSON.parse(cleanedJson);
        if (this.isPlainObject(candidate)) {
          parsed = candidate;
        } else {
          errors.push('AI response JSON must be an object.');
        }
      } catch (err) {
        errors.push(
          `Invalid JSON returned by AI: ${err instanceof Error ? err.message : 'Parse error'}`
        );
      }
    } else if (this.isPlainObject(rawInput)) {
      parsed = rawInput;
    } else {
      errors.push('Extraction input must be a JSON string or object.');
    }

    if (!parsed) {
      const empty = this.createEmptyExtraction();
      return {
        valid: false,
        data: empty,
        errors,
        warnings,
        missingRequiredFields: this.findMissingRequiredFields(empty)
      };
    }

    const vitalsRaw = this.isPlainObject(parsed['vitals']) ? parsed['vitals'] : {};

    const normalized: ConsultationExtraction = {
      patient_name: this.normalizeStringField(parsed['patient_name'], 'patient_name', warnings),
      patient_id: this.normalizeStringField(parsed['patient_id'], 'patient_id', warnings),
      age: this.normalizeNumberField(parsed['age'], 'age', 0, 130, warnings),
      sex: this.normalizeStringField(parsed['sex'], 'sex', warnings),
      chief_complaint: this.normalizeStringField(
        parsed['chief_complaint'],
        'chief_complaint',
        warnings
      ),
      duration: this.normalizeStringField(parsed['duration'], 'duration', warnings),
      follow_up_date: this.normalizeFollowUpField(
        parsed['follow_up_date'],
        consultationDateIso,
        warnings
      ),
      medications: this.normalizeMedications(parsed['medications'], warnings),
      history: this.normalizeStringArray(parsed['history'], 'history', warnings),
      investigations: this.normalizeStringArray(
        parsed['investigations'],
        'investigations',
        warnings
      ),
      diagnosis: this.normalizeDiagnosis(parsed['diagnosis'], warnings),
      vitals: {
        bp_systolic: this.normalizeNumberField(
          vitalsRaw['bp_systolic'],
          'vitals.bp_systolic',
          40,
          300,
          warnings
        ),
        bp_diastolic: this.normalizeNumberField(
          vitalsRaw['bp_diastolic'],
          'vitals.bp_diastolic',
          20,
          200,
          warnings
        )
      },
      extraction_summary: {
        extracted: [],
        inferred: [],
        missing: []
      }
    };

    // Always synchronize extraction_summary deterministically in TypeScript
    normalized.extraction_summary = this.buildExtractionSummary(normalized);

    const missingRequiredFields = this.findMissingRequiredFields(normalized);

    return {
      valid: errors.length === 0,
      data: normalized,
      errors,
      warnings,
      missingRequiredFields
    };
  }

  /**
   * Recomputes extraction_summary and missing required fields after the doctor
   * edits or confirms fields in the UI.
   */
  synchronizeSummary(data: ConsultationExtraction): {
    extraction_summary: ExtractionSummary;
    missingRequiredFields: string[];
  } {
    const extraction_summary = this.buildExtractionSummary(data);
    data.extraction_summary = extraction_summary;
    return {
      extraction_summary,
      missingRequiredFields: this.findMissingRequiredFields(data)
    };
  }

  /**
   * Rebuilds extraction_summary arrays from all classified fields.
   */
  buildExtractionSummary(data: ConsultationExtraction): ExtractionSummary {
    const summary: ExtractionSummary = {
      extracted: [],
      inferred: [],
      missing: []
    };

    const addEntry = (fieldName: string, status: FieldStatus): void => {
      summary[status].push(fieldName);
    };

    addEntry('patient_name', data.patient_name.status);
    addEntry('patient_id', data.patient_id.status);
    addEntry('age', data.age.status);
    addEntry('sex', data.sex.status);
    addEntry('chief_complaint', data.chief_complaint.status);
    addEntry('duration', data.duration.status);
    addEntry('vitals.bp_systolic', data.vitals.bp_systolic.status);
    addEntry('vitals.bp_diastolic', data.vitals.bp_diastolic.status);
    addEntry('follow_up_date', data.follow_up_date.status);

    data.history.forEach((item, index) => {
      addEntry(`history[${index}]`, item.status);
    });

    data.investigations.forEach((item, index) => {
      addEntry(`investigations[${index}]`, item.status);
    });

    data.diagnosis.forEach((item, index) => {
      addEntry(`diagnosis[${index}] (${item.certainty})`, item.name.status);
    });

    data.medications.forEach((med, index) => {
      addEntry(`medications[${index}].name`, med.name.status);
      addEntry(`medications[${index}].dose`, med.dose.status);
      addEntry(`medications[${index}].frequency`, med.frequency.status);
      addEntry(`medications[${index}].action`, med.action.status);
    });

    return summary;
  }

  /**
   * Lists required clinical fields that are currently marked as missing.
   */
  findMissingRequiredFields(data: ConsultationExtraction): string[] {
    const missing: string[] = [];

    if (data.patient_name.status === 'missing') missing.push('patient_name');
    if (data.patient_id.status === 'missing') missing.push('patient_id');
    if (data.age.status === 'missing') missing.push('age');
    if (data.sex.status === 'missing') missing.push('sex');
    if (data.chief_complaint.status === 'missing') missing.push('chief_complaint');
    if (data.duration.status === 'missing') missing.push('duration');

    data.medications.forEach((med, index) => {
      if (med.name.status === 'missing') missing.push(`medications[${index}].name`);
      if (med.dose.status === 'missing') missing.push(`medications[${index}].dose`);
      if (med.frequency.status === 'missing') missing.push(`medications[${index}].frequency`);
    });

    return missing;
  }

  /**
   * Creates an empty, valid ConsultationExtraction object where all fields start as missing.
   */
  createEmptyExtraction(): ConsultationExtraction {
    const empty: ConsultationExtraction = {
      patient_name: this.createMissingField<string>(),
      patient_id: this.createMissingField<string>(),
      age: this.createMissingField<number>(),
      sex: this.createMissingField<string>(),
      chief_complaint: this.createMissingField<string>(),
      duration: this.createMissingField<string>(),
      follow_up_date: this.dateInferenceService.createMissingFollowUp(),
      medications: [],
      history: [],
      investigations: [],
      diagnosis: [],
      vitals: {
        bp_systolic: this.createMissingField<number>(),
        bp_diastolic: this.createMissingField<number>()
      },
      extraction_summary: {
        extracted: [],
        inferred: [],
        missing: []
      }
    };
    empty.extraction_summary = this.buildExtractionSummary(empty);
    return empty;
  }

  createMissingField<T>(): ClassifiedField<T> {
    return {
      value: null,
      status: 'missing',
      source: null,
      confirmed: false
    };
  }

  private normalizeStringField(
    raw: unknown,
    fieldPath: string,
    warnings: string[]
  ): ClassifiedField<string> {
    if (raw === null || raw === undefined) {
      return this.createMissingField<string>();
    }

    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) {
        return this.createMissingField<string>();
      }
      warnings.push(`${fieldPath} returned as plain string; normalized to extracted.`);
      return {
        value: trimmed,
        status: 'extracted',
        source: 'Provided without explicit source metadata',
        ambiguous: true,
        review_note: 'Verify source in transcript.'
      };
    }

    if (!this.isPlainObject(raw)) {
      warnings.push(`${fieldPath} had unexpected format and was marked missing.`);
      return this.createMissingField<string>();
    }

    const rawVal = raw['value'];
    const value =
      typeof rawVal === 'string' && rawVal.trim().length > 0 ? rawVal.trim() : null;
    const status = this.normalizeStatus(raw['status'], value !== null, fieldPath, warnings);
    const source = typeof raw['source'] === 'string' && raw['source'].trim() ? raw['source'].trim() : null;

    if (status === 'missing' || value === null) {
      return this.createMissingField<string>();
    }

    return {
      value,
      status,
      source,
      ambiguous: Boolean(raw['ambiguous']),
      review_note: typeof raw['review_note'] === 'string' ? raw['review_note'] : null,
      // Inferred fields must remain unconfirmed until doctor review
      confirmed: status === 'inferred' ? false : true
    };
  }

  private normalizeNumberField(
    raw: unknown,
    fieldPath: string,
    min: number,
    max: number,
    warnings: string[]
  ): ClassifiedField<number> {
    if (raw === null || raw === undefined) {
      return this.createMissingField<number>();
    }

    if (typeof raw === 'number') {
      if (Number.isFinite(raw) && raw >= min && raw <= max) {
        return {
          value: raw,
          status: 'extracted',
          source: 'Provided without explicit source metadata',
          ambiguous: true
        };
      }
      warnings.push(`${fieldPath} numeric value ${raw} out of expected range (${min}-${max}).`);
      return this.createMissingField<number>();
    }

    if (!this.isPlainObject(raw)) {
      warnings.push(`${fieldPath} had unexpected format and was marked missing.`);
      return this.createMissingField<number>();
    }

    const rawVal = raw['value'];
    let parsedNumber: number | null = null;
    if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      parsedNumber = rawVal;
    } else if (typeof rawVal === 'string' && rawVal.trim() !== '') {
      const n = Number(rawVal.trim());
      if (Number.isFinite(n)) {
        parsedNumber = n;
      }
    }

    let ambiguous = Boolean(raw['ambiguous']);
    let reviewNote = typeof raw['review_note'] === 'string' ? raw['review_note'] : null;

    if (parsedNumber !== null && (parsedNumber < min || parsedNumber > max)) {
      warnings.push(
        `${fieldPath} value (${parsedNumber}) is outside typical clinical range (${min}-${max}). Flagged for doctor review.`
      );
      ambiguous = true;
      reviewNote = reviewNote || `Value ${parsedNumber} is outside typical range (${min}-${max}).`;
    }

    const status = this.normalizeStatus(
      raw['status'],
      parsedNumber !== null,
      fieldPath,
      warnings
    );
    const source = typeof raw['source'] === 'string' && raw['source'].trim() ? raw['source'].trim() : null;

    if (status === 'missing' || parsedNumber === null) {
      return this.createMissingField<number>();
    }

    return {
      value: parsedNumber,
      status,
      source,
      ambiguous,
      review_note: reviewNote,
      confirmed: status === 'inferred' ? false : true
    };
  }

  private normalizeFollowUpField(
    raw: unknown,
    consultationDateIso: string,
    warnings: string[]
  ): FollowUpDateField {
    if (!this.isPlainObject(raw)) {
      return this.dateInferenceService.createMissingFollowUp();
    }

    const originalPhrase =
      typeof raw['original_phrase'] === 'string' && raw['original_phrase'].trim()
        ? raw['original_phrase'].trim()
        : null;
    const source =
      typeof raw['source'] === 'string' && raw['source'].trim()
        ? raw['source'].trim()
        : null;
    const rawStatus = raw['status'];

    if (!originalPhrase && rawStatus === 'missing') {
      return this.dateInferenceService.createMissingFollowUp();
    }

    if (originalPhrase) {
      // Deterministically calculate date or range in TypeScript rather than trusting LLM math
      const deterministic = this.dateInferenceService.resolveFollowUpPhrase(
        originalPhrase,
        consultationDateIso,
        source
      );

      if (raw['ambiguous']) {
        deterministic.ambiguous = true;
      }
      if (typeof raw['review_note'] === 'string' && raw['review_note'].trim()) {
        deterministic.review_note = raw['review_note'].trim();
      }
      // Never allow AI to auto-confirm inferred follow-up dates
      if (deterministic.status === 'inferred') {
        deterministic.confirmed = false;
      }
      return deterministic;
    }

    // Fallback if AI returned an explicit actual_date without original_phrase
    if (typeof raw['actual_date'] === 'string' && raw['actual_date'].trim()) {
      const status = this.normalizeStatus(rawStatus, true, 'follow_up_date', warnings);
      return {
        original_phrase: raw['actual_date'].trim(),
        start_date: null,
        end_date: null,
        actual_date: raw['actual_date'].trim(),
        status,
        source,
        confirmed: status !== 'inferred'
      };
    }

    return this.dateInferenceService.createMissingFollowUp();
  }

  private normalizeMedications(raw: unknown, warnings: string[]): MedicationItem[] {
    if (!Array.isArray(raw)) {
      return [];
    }

    const result: MedicationItem[] = [];
    raw.forEach((item, index) => {
      if (!this.isPlainObject(item)) {
        warnings.push(`medications[${index}] skipped because it is not an object.`);
        return;
      }

      const name = this.normalizeStringField(item['name'], `medications[${index}].name`, warnings);
      const dose = this.normalizeStringField(item['dose'], `medications[${index}].dose`, warnings);
      const frequency = this.normalizeStringField(
        item['frequency'],
        `medications[${index}].frequency`,
        warnings
      );
      const action = this.normalizeMedicationAction(
        item['action'],
        `medications[${index}].action`,
        warnings
      );

      result.push({ name, dose, frequency, action });
    });

    return result;
  }

  private normalizeMedicationAction(
    raw: unknown,
    fieldPath: string,
    warnings: string[]
  ): ClassifiedField<MedicationAction> {
    if (!this.isPlainObject(raw)) {
      if (typeof raw === 'string' && this.validMedicationActions.has(raw.toLowerCase() as MedicationAction)) {
        return {
          value: raw.toLowerCase() as MedicationAction,
          status: 'extracted',
          source: 'Normalized from plain action string',
          confirmed: true
        };
      }
      return this.createMissingField<MedicationAction>();
    }

    const rawVal = typeof raw['value'] === 'string' ? raw['value'].trim().toLowerCase() : '';
    if (!this.validMedicationActions.has(rawVal as MedicationAction)) {
      if (rawVal) {
        warnings.push(`${fieldPath} has unrecognized action "${rawVal}". Marked missing.`);
      }
      return this.createMissingField<MedicationAction>();
    }

    const status = this.normalizeStatus(raw['status'], true, fieldPath, warnings);
    const source = typeof raw['source'] === 'string' && raw['source'].trim() ? raw['source'].trim() : null;

    return {
      value: rawVal as MedicationAction,
      status,
      source,
      ambiguous: Boolean(raw['ambiguous']),
      review_note: typeof raw['review_note'] === 'string' ? raw['review_note'] : null,
      confirmed: status !== 'inferred'
    };
  }

  private normalizeStringArray(
    raw: unknown,
    fieldPath: string,
    warnings: string[]
  ): ClassifiedField<string>[] {
    if (!Array.isArray(raw)) {
      return [];
    }

    const items: ClassifiedField<string>[] = [];
    raw.forEach((entry, index) => {
      const normalized = this.normalizeStringField(entry, `${fieldPath}[${index}]`, warnings);
      if (normalized.value !== null) {
        items.push(normalized);
      }
    });
    return items;
  }

  private normalizeDiagnosis(raw: unknown, warnings: string[]): DiagnosisItem[] {
    if (!Array.isArray(raw)) {
      return [];
    }

    const items: DiagnosisItem[] = [];
    raw.forEach((entry, index) => {
      if (!this.isPlainObject(entry)) {
        return;
      }
      const nameField = this.normalizeStringField(
        entry['name'] ?? entry,
        `diagnosis[${index}].name`,
        warnings
      );
      if (nameField.value === null) {
        return;
      }

      const rawCertainty =
        typeof entry['certainty'] === 'string' ? entry['certainty'].trim().toLowerCase() : '';
      const certainty: DiagnosisCertainty =
        rawCertainty === 'confirmed' ? 'confirmed' : 'suspected';

      if (certainty === 'suspected' && nameField.status === 'inferred') {
        nameField.confirmed = false;
      }

      items.push({
        name: nameField,
        certainty
      });
    });
    return items;
  }

  private normalizeStatus(
    rawStatus: unknown,
    hasValue: boolean,
    fieldPath: string,
    warnings: string[]
  ): FieldStatus {
    if (!hasValue) {
      return 'missing';
    }
    if (typeof rawStatus === 'string') {
      const lower = rawStatus.trim().toLowerCase() as FieldStatus;
      if (this.validStatuses.has(lower)) {
        if (lower === 'missing') {
          warnings.push(`${fieldPath} had a value while marked missing; corrected to extracted.`);
          return 'extracted';
        }
        return lower;
      }
    }
    warnings.push(`${fieldPath} had invalid status; defaulted to inferred for review.`);
    return 'inferred';
  }

  private stripMarkdownCodeFence(text: string): string {
    const trimmed = text.trim();
    const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return fenceMatch ? fenceMatch[1].trim() : trimmed;
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
