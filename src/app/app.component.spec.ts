import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';
import { AIExtractionConfig } from './models/consultation.model';
import { AIExtractionService } from './services/ai-extraction.service';
import { DateInferenceService } from './services/date-inference.service';
import { JsonValidationService } from './services/json-validation.service';

describe('Clinical Consultation AI Agent', () => {
  let aiService: AIExtractionService;
  let dateService: DateInferenceService;
  let validationService: JsonValidationService;

  const mockConfig: AIExtractionConfig = {
    mode: 'mock',
    apiKey: '',
    model: 'mock'
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent]
    }).compileComponents();

    aiService = TestBed.inject(AIExtractionService);
    dateService = TestBed.inject(DateInferenceService);
    validationService = TestBed.inject(JsonValidationService);
  });

  it('should create the app and render heading', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance).toBeTruthy();
    expect(compiled.querySelector('h1')?.textContent).toContain('Clinical Consultation AI Agent');
  });

  it('Sample 1: extracts patient details, complaint, duration, medication, and infers next week range', async () => {
    const conversation =
      'Patient: My name is Rahul. I am 35 years old. I have a headache for three days.\n' +
      'Doctor: Start Paracetamol 500 mg twice daily. Visit me next week.';

    const result = await aiService.extractConsultation(conversation, '2026-12-14', mockConfig);

    expect(result.valid).toBeTrue();
    expect(result.data.patient_name.value).toBe('Rahul');
    expect(result.data.patient_name.status).toBe('extracted');
    expect(result.data.age.value).toBe(35);
    expect(result.data.age.status).toBe('extracted');
    expect(result.data.patient_id.value).toBeNull();
    expect(result.data.patient_id.status).toBe('missing');
    expect(result.data.sex.value).toBeNull();
    expect(result.data.sex.status).toBe('missing');

    expect(result.data.chief_complaint.value).toBe('Headache');
    expect(result.data.chief_complaint.status).toBe('extracted');
    expect(result.data.duration.value).toBe('3 days');
    expect(result.data.duration.status).toBe('extracted');

    expect(result.data.medications.length).toBe(1);
    expect(result.data.medications[0].name.value).toBe('Paracetamol');
    expect(result.data.medications[0].dose.value).toBe('500 mg');
    expect(result.data.medications[0].frequency.value).toBe('twice daily');
    expect(result.data.medications[0].action.value).toBe('start');

    expect(result.data.follow_up_date.original_phrase).toBe('Next week');
    expect(result.data.follow_up_date.start_date).toBe('2026-12-21');
    expect(result.data.follow_up_date.end_date).toBe('2026-12-27');
    expect(result.data.follow_up_date.actual_date).toBeNull();
    expect(result.data.follow_up_date.status).toBe('inferred');
    expect(result.data.follow_up_date.confirmed).toBeFalse();
  });

  it('Sample 2: extracts complaint, duration, medication action, infers +5 days, keeps unknown med details missing', async () => {
    const conversation =
      'Patient: I have stomach pain since yesterday.\n' +
      'Doctor: Continue your existing medication. Come back after five days.';

    const result = await aiService.extractConsultation(conversation, '2026-12-14', mockConfig);

    expect(result.valid).toBeTrue();
    expect(result.data.chief_complaint.value).toBe('Stomach pain');
    expect(result.data.chief_complaint.status).toBe('extracted');
    expect(result.data.duration.value).toBe('Since yesterday');
    expect(result.data.duration.status).toBe('extracted');

    expect(result.data.medications.length).toBe(1);
    expect(result.data.medications[0].action.value).toBe('continue');
    expect(result.data.medications[0].action.status).toBe('extracted');
    expect(result.data.medications[0].name.value).toBeNull();
    expect(result.data.medications[0].name.status).toBe('missing');
    expect(result.data.medications[0].dose.value).toBeNull();
    expect(result.data.medications[0].dose.status).toBe('missing');
    expect(result.data.medications[0].frequency.value).toBeNull();
    expect(result.data.medications[0].frequency.status).toBe('missing');

    expect(result.data.follow_up_date.actual_date).toBe('2026-12-19');
    expect(result.data.follow_up_date.status).toBe('inferred');
    expect(result.data.follow_up_date.confirmed).toBeFalse();
  });

  it('Sample 3: extracts fever and marks unavailable required fields as missing', async () => {
    const conversation = 'Patient: I am having fever.';

    const result = await aiService.extractConsultation(conversation, '2026-12-14', mockConfig);

    expect(result.valid).toBeTrue();
    expect(result.data.chief_complaint.value).toBe('Fever');
    expect(result.data.chief_complaint.status).toBe('extracted');
    expect(result.data.patient_name.status).toBe('missing');
    expect(result.data.patient_id.status).toBe('missing');
    expect(result.data.age.status).toBe('missing');
    expect(result.data.sex.status).toBe('missing');
    expect(result.data.duration.status).toBe('missing');
    expect(result.data.medications.length).toBe(0);
    expect(result.missingRequiredFields).toContain('patient_name');
    expect(result.missingRequiredFields).toContain('patient_id');
    expect(result.missingRequiredFields).toContain('age');
    expect(result.missingRequiredFields).toContain('sex');
    expect(result.missingRequiredFields).toContain('duration');
  });

  it('handles malformed AI JSON gracefully', () => {
    const result = validationService.validateAndNormalize('{ bad json', '2026-12-14');
    expect(result.valid).toBeFalse();
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('never allows inferred follow-up dates to come back pre-confirmed from AI JSON', () => {
    const aiJson = JSON.stringify({
      follow_up_date: {
        original_phrase: 'Next week',
        actual_date: '2026-12-22',
        status: 'inferred',
        confirmed: true,
        source: 'Doctor said next week'
      }
    });

    const result = validationService.validateAndNormalize(aiJson, '2026-12-14');
    expect(result.valid).toBeTrue();
    expect(result.data.follow_up_date.start_date).toBe('2026-12-21');
    expect(result.data.follow_up_date.end_date).toBe('2026-12-27');
    expect(result.data.follow_up_date.actual_date).toBeNull();
    expect(result.data.follow_up_date.confirmed).toBeFalse();
  });

  it('handles empty conversation error cleanly', async () => {
    const result = await aiService.extractConsultation('   ', '2026-12-14', mockConfig);
    expect(result.valid).toBeFalse();
    expect(result.errors[0]).toContain('empty');
  });

  it('keeps extraction_summary synchronized', async () => {
    const result = await aiService.extractConsultation(
      'Patient: I am having fever.',
      '2026-12-14',
      mockConfig
    );
    expect(result.data.extraction_summary.extracted).toContain('chief_complaint');
    expect(result.data.extraction_summary.missing).toContain('patient_name');
    expect(result.data.extraction_summary.missing).toContain('duration');
  });

  it('calculates explicit date as extracted in DateInferenceService', () => {
    const followUp = dateService.resolveFollowUpPhrase(
      '20 December 2026',
      '2026-12-14',
      'Doctor specified date'
    );
    expect(followUp.actual_date).toBe('2026-12-20');
    expect(followUp.status).toBe('extracted');
  });
});
