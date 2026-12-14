import { TestBed } from '@angular/core/testing';
import { AiExtractionService } from './ai-extraction.service';

describe('AiExtractionService', () => {
  let service: AiExtractionService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(AiExtractionService);
  });

  it('should handle Example 1: Rahul, headache, Paracetamol, next week', async () => {
    const text =
      'Patient: My name is Rahul. I am 35 years old. I have a headache for three days.\n' +
      'Doctor: Start Paracetamol 500 mg twice daily. Visit me next week.';

    const result = await service.extractFromConversation(text, '2026-12-14', {
      mode: 'mock',
    });

    expect(result.patient_name.value).toBe('Rahul');
    expect(result.patient_name.status).toBe('extracted');

    expect(result.age.value).toBe(35);
    expect(result.age.status).toBe('extracted');

    expect(result.patient_id.value).toBeNull();
    expect(result.patient_id.status).toBe('missing');

    expect(result.sex.value).toBeNull();
    expect(result.sex.status).toBe('missing');

    expect(result.chief_complaint.value).toBe('Headache');
    expect(result.chief_complaint.status).toBe('extracted');

    expect(result.duration.value).toBe('3 days');
    expect(result.duration.status).toBe('extracted');

    expect(result.medications.length).toBe(1);
    expect(result.medications[0].name.value).toBe('Paracetamol');
    expect(result.medications[0].dose.value).toBe('500 mg');
    expect(result.medications[0].frequency.value).toBe('twice daily');
    expect(result.medications[0].action.value).toBe('start');

    expect(result.follow_up_date.original_phrase).toBe('Next week');
    expect(result.follow_up_date.start_date).toBe('2026-12-21');
    expect(result.follow_up_date.end_date).toBe('2026-12-27');
    expect(result.follow_up_date.actual_date).toBeNull();
    expect(result.follow_up_date.status).toBe('inferred');
  });

  it('should handle Example 2: stomach pain, continue existing medication, after five days', async () => {
    const text =
      'Patient: I have stomach pain since yesterday.\n' +
      'Doctor: Continue your existing medication. Come back after five days.';

    const result = await service.extractFromConversation(text, '2026-12-14', {
      mode: 'mock',
    });

    expect(result.chief_complaint.value).toBe('Stomach pain');
    expect(result.chief_complaint.status).toBe('extracted');

    expect(result.duration.value).toBe('since yesterday');
    expect(result.duration.status).toBe('extracted');

    expect(result.medications.length).toBe(1);
    expect(result.medications[0].action.value).toBe('continue');
    expect(result.medications[0].name.status).toBe('missing');
    expect(result.medications[0].dose.status).toBe('missing');
    expect(result.medications[0].frequency.status).toBe('missing');

    expect(result.follow_up_date.start_date).toBe('2026-12-19');
    expect(result.follow_up_date.end_date).toBe('2026-12-19');
    expect(result.follow_up_date.actual_date).toBeNull();
    expect(result.follow_up_date.status).toBe('inferred');
  });

  it('should handle Example 3: fever only with missing patient details', async () => {
    const text = 'Patient: I am having fever.';

    const result = await service.extractFromConversation(text, '2026-12-14', {
      mode: 'mock',
    });

    expect(result.chief_complaint.value).toBe('Fever');
    expect(result.chief_complaint.status).toBe('extracted');

    expect(result.patient_name.status).toBe('missing');
    expect(result.patient_id.status).toBe('missing');
    expect(result.age.status).toBe('missing');
    expect(result.sex.status).toBe('missing');
    expect(result.duration.status).toBe('missing');
    expect(result.medications.length).toBe(0);
    expect(result.follow_up_date.status).toBe('missing');
  });

  it('should extract vitals, history, investigations, and distinguish suspected vs confirmed diagnosis', async () => {
    const text =
      'Patient: Name: Anita, Patient ID: P102, 42 years old, Female. History of diabetes. BP 130/85.\n' +
      'Doctor: Suspected migraine. Confirmed diagnosis of hypertension. Order CBC.';

    const result = await service.extractFromConversation(text, '2026-12-14', {
      mode: 'mock',
    });

    expect(result.patient_name.value).toBe('Anita');
    expect(result.patient_id.value).toBe('P102');
    expect(result.age.value).toBe(42);
    expect(result.sex.value).toBe('Female');
    expect(result.vitals.bp_systolic.value).toBe(130);
    expect(result.vitals.bp_diastolic.value).toBe(85);
    expect(result.history[0].condition).toBe('Diabetes');
    expect(result.investigations[0].name.toUpperCase()).toBe('CBC');

    const suspected = result.diagnosis.find((d) => d.name === 'Migraine');
    const confirmed = result.diagnosis.find((d) => d.name === 'Hypertension');
    expect(suspected?.certainty).toBe('suspected');
    expect(confirmed?.certainty).toBe('confirmed');
  });
});
