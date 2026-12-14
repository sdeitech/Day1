import { TestBed } from '@angular/core/testing';
import { DateInferenceService } from './date-inference.service';
import { JsonValidationService } from './json-validation.service';
import { AiExtractionService } from './ai-extraction.service';

describe('DateInferenceService & JsonValidationService', () => {
  let dateService: DateInferenceService;
  let validationService: JsonValidationService;
  let extractionService: AiExtractionService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    dateService = TestBed.inject(DateInferenceService);
    validationService = TestBed.inject(JsonValidationService);
    extractionService = TestBed.inject(AiExtractionService);
  });

  it('should calculate next week range from 2026-12-14 as 2026-12-21 to 2026-12-27 with null actual_date', () => {
    const resolved = dateService.resolveFollowUpDate(
      {
        original_phrase: 'Next week',
        start_date: null,
        end_date: null,
        actual_date: null,
        status: 'inferred',
        source: 'Doctor requested a visit next week',
      },
      '2026-12-14'
    );

    expect(resolved.start_date).toBe('2026-12-21');
    expect(resolved.end_date).toBe('2026-12-27');
    expect(resolved.actual_date).toBeNull();
    expect(resolved.status).toBe('inferred');
  });

  it('should reject an unconfirmed actual_date when only a date range is provided', async () => {
    const data = await extractionService.extractFromConversation(
      'Patient: My name is Rahul. Doctor: Visit me next week.',
      '2026-12-14',
      { mode: 'mock' }
    );

    data.follow_up_date.actual_date = '2026-12-22';
    data.follow_up_date.confirmed = false;

    const validation = validationService.validate(data);
    expect(validation.isValid).toBeFalse();
    expect(validation.errors.length).toBeGreaterThan(0);
  });
});
