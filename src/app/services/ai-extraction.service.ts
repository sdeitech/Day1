import { Injectable } from '@angular/core';
import {
  AIExtractionConfig,
  ClassifiedField,
  DiagnosisItem,
  MedicationAction,
  MedicationItem,
  ValidationResult
} from '../models/consultation.model';
import { JsonValidationService } from './json-validation.service';

/**
 * Coordinates clinical conversation understanding using either:
 * 1) A configurable AI provider (OpenAI or Gemini browser experimentation mode), or
 * 2) Built-in deterministic NLP mock extraction (works offline with no API key).
 *
 * SECURITY NOTE:
 * Direct browser API calls with user-supplied API keys are ONLY suitable for local
 * experimentation with non-sensitive sample data. Production clinical apps must
 * route requests through a secure backend proxy.
 */
@Injectable({
  providedIn: 'root'
})
export class AIExtractionService {
  private readonly wordNumbers: Record<string, string> = {
    one: '1',
    two: '2',
    three: '3',
    four: '4',
    five: '5',
    six: '6',
    seven: '7',
    eight: '8',
    nine: '9',
    ten: '10',
    eleven: '11',
    twelve: '12',
    fourteen: '14',
    fifteen: '15',
    twenty: '20',
    thirty: '30'
  };

  constructor(private readonly jsonValidationService: JsonValidationService) {}

  /**
   * Main entry point for both voice-transcribed text and typed/pasted text.
   */
  async extractConsultation(
    conversationText: string,
    consultationDateIso: string,
    config: AIExtractionConfig
  ): Promise<ValidationResult> {
    const trimmed = conversationText.trim();
    if (!trimmed) {
      const empty = this.jsonValidationService.createEmptyExtraction();
      return {
        valid: false,
        data: empty,
        errors: ['Conversation text is empty. Please enter or record a consultation first.'],
        warnings: [],
        missingRequiredFields: this.jsonValidationService.findMissingRequiredFields(empty)
      };
    }

    let rawAiPayload: unknown;

    if (config.mode === 'openai') {
      rawAiPayload = await this.callOpenAiProvider(trimmed, consultationDateIso, config);
    } else if (config.mode === 'gemini') {
      rawAiPayload = await this.callGeminiProvider(trimmed, consultationDateIso, config);
    } else {
      rawAiPayload = this.runMockExtraction(trimmed);
    }

    return this.jsonValidationService.validateAndNormalize(
      rawAiPayload,
      consultationDateIso
    );
  }

  /**
   * Builds the structured extraction prompt sent to external LLM providers.
   */
  buildExtractionPrompt(conversationText: string, consultationDateIso: string): string {
    return [
      'You are a Clinical Consultation AI Agent.',
      `Consultation Date: ${consultationDateIso}`,
      'Analyze the doctor-patient conversation and return ONLY valid JSON matching the schema below.',
      'Rules:',
      '1. Classify EVERY field as "extracted", "inferred", or "missing".',
      '2. Never guess or fabricate medication names, doses, frequencies, diagnoses, patient IDs, age, or sex.',
      '3. If a value is not mentioned or reliably derivable, set value: null, status: "missing", source: null.',
      '4. For relative follow-up dates (like "next week" or "after five days"), set original_phrase and status: "inferred". Do NOT convert date ranges into an exact actual_date.',
      '5. Distinguish suspected vs confirmed diagnoses.',
      '6. Flag uncertain items with "ambiguous": true and "review_note".',
      '',
      'Required JSON structure:',
      JSON.stringify({
        patient_name: { value: null, status: 'missing', source: null },
        patient_id: { value: null, status: 'missing', source: null },
        age: { value: null, status: 'missing', source: null },
        sex: { value: null, status: 'missing', source: null },
        chief_complaint: { value: null, status: 'missing', source: null },
        duration: { value: null, status: 'missing', source: null },
        follow_up_date: {
          original_phrase: null,
          start_date: null,
          end_date: null,
          actual_date: null,
          status: 'missing',
          source: null
        },
        medications: [
          {
            name: { value: null, status: 'missing', source: null },
            dose: { value: null, status: 'missing', source: null },
            frequency: { value: null, status: 'missing', source: null },
            action: { value: 'start', status: 'extracted', source: '...' }
          }
        ],
        history: [],
        investigations: [],
        diagnosis: [],
        vitals: {
          bp_systolic: { value: null, status: 'missing', source: null },
          bp_diastolic: { value: null, status: 'missing', source: null }
        },
        extraction_summary: { extracted: [], inferred: [], missing: [] }
      }),
      '',
      'Conversation:',
      conversationText
    ].join('\n');
  }

  /**
   * Provider adapter for OpenAI Chat Completions API.
   * Kept isolated so it can be replaced with a backend API call later.
   */
  private async callOpenAiProvider(
    conversationText: string,
    consultationDateIso: string,
    config: AIExtractionConfig
  ): Promise<string> {
    if (!config.apiKey.trim()) {
      throw new Error('OpenAI API key is required when OpenAI mode is selected.');
    }

    const endpoint = config.endpoint?.trim() || 'https://api.openai.com/v1/chat/completions';
    const model = config.model.trim() || 'gpt-4o-mini';

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You extract structured clinical consultation JSON accurately and conservatively.'
          },
          {
            role: 'user',
            content: this.buildExtractionPrompt(conversationText, consultationDateIso)
          }
        ]
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI API error (${response.status}): ${errorText}`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('OpenAI response did not include message content.');
    }
    return content;
  }

  /**
   * Provider adapter for Google Gemini generateContent API.
   * Kept isolated so it can be replaced with a backend API call later.
   */
  private async callGeminiProvider(
    conversationText: string,
    consultationDateIso: string,
    config: AIExtractionConfig
  ): Promise<string> {
    if (!config.apiKey.trim()) {
      throw new Error('Gemini API key is required when Gemini mode is selected.');
    }

    const model = config.model.trim() || 'gemini-2.0-flash';
    const endpoint =
      config.endpoint?.trim() ||
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey.trim())}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: this.buildExtractionPrompt(conversationText, consultationDateIso)
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini API error (${response.status}): ${errorText}`);
    }

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new Error('Gemini response did not include generated JSON text.');
    }
    return text;
  }

  /**
   * Rule-based NLP extraction engine for Mock Mode.
   * Dynamically parses any conversation text rather than returning hardcoded JSON.
   */
  private runMockExtraction(conversationText: string): Record<string, unknown> {
    const sentences = this.splitIntoSentences(conversationText);

    const patientName = this.extractPatientName(sentences);
    const patientId = this.extractPatientId(sentences);
    const age = this.extractAge(sentences);
    const sex = this.extractSex(sentences);
    const { chiefComplaint, duration } = this.extractComplaintAndDuration(sentences);
    const vitals = this.extractVitals(sentences);
    const history = this.extractHistory(sentences);
    const medications = this.extractMedications(sentences);
    const investigations = this.extractInvestigations(sentences);
    const diagnosis = this.extractDiagnosis(sentences);
    const followUpPhrase = this.extractFollowUpPhrase(sentences);

    return {
      patient_name: patientName,
      patient_id: patientId,
      age,
      sex,
      chief_complaint: chiefComplaint,
      duration,
      follow_up_date: followUpPhrase
        ? {
            original_phrase: followUpPhrase.phrase,
            start_date: null,
            end_date: null,
            actual_date: null,
            status: 'inferred',
            source: followUpPhrase.source
          }
        : {
            original_phrase: null,
            start_date: null,
            end_date: null,
            actual_date: null,
            status: 'missing',
            source: null
          },
      medications,
      history,
      investigations,
      diagnosis,
      vitals,
      extraction_summary: {
        extracted: [],
        inferred: [],
        missing: []
      }
    };
  }

  private splitIntoSentences(text: string): string[] {
    return text
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  private stripSpeakerLabel(sentence: string): string {
    return sentence.replace(/^(?:patient|doctor|dr\.?)\s*:\s*/i, '').trim();
  }

  private extractPatientName(sentences: string[]): ClassifiedField<string> {
    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const nameMatch =
        clean.match(/\bmy name is\s+([A-Za-z]+(?:\s+(?!(?:and|who|i|from|age)\b)[A-Za-z]+)?)/i) ||
        clean.match(/\bpatient(?:\s+name)?\s*(?:is|:)\s*([A-Za-z]+(?:\s+(?!(?:and|who|i|from|age)\b)[A-Za-z]+)?)/i);

      if (nameMatch) {
        const value = this.toTitleCase(nameMatch[1].trim());
        return {
          value,
          status: 'extracted',
          source: `Stated in conversation: "${sentence}"`
        };
      }
    }
    return this.missingField<string>();
  }

  private extractPatientId(sentences: string[]): ClassifiedField<string> {
    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const idMatch = clean.match(
        /\b(?:patient\s*id|mrn|id\s*number|id)\s*(?:is|:|#)?\s*([A-Za-z0-9-]{2,20})\b/i
      );
      if (idMatch) {
        return {
          value: idMatch[1].toUpperCase(),
          status: 'extracted',
          source: `Stated in conversation: "${sentence}"`
        };
      }
    }
    return this.missingField<string>();
  }

  private extractAge(sentences: string[]): ClassifiedField<number> {
    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const ageMatch =
        clean.match(/\b(?:i am|i'm|age\s*(?:is|:)?)\s*(\d{1,3})\s*(?:years?\s*old|yrs?\s*old|y\/o)?\b/i) ||
        clean.match(/\b(\d{1,3})[\s-]*(?:year|yr)s?[\s-]*old\b/i);

      if (ageMatch) {
        const ageNum = Number(ageMatch[1]);
        if (Number.isFinite(ageNum) && ageNum >= 0 && ageNum <= 130) {
          return {
            value: ageNum,
            status: 'extracted',
            source: `Stated in conversation: "${sentence}"`
          };
        }
      }
    }
    return this.missingField<number>();
  }

  private extractSex(sentences: string[]): ClassifiedField<string> {
    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const explicitSex = clean.match(/\b(?:sex|gender)\s*(?:is|:)?\s*(male|female|other)\b/i);
      if (explicitSex) {
        return {
          value: this.toTitleCase(explicitSex[1]),
          status: 'extracted',
          source: `Stated in conversation: "${sentence}"`
        };
      }

      const identitySex = clean.match(/\b(?:i am a|patient is a|\d+[\s-]*(?:year|yr)s?[\s-]*old)\s*(male|female|man|woman)\b/i);
      if (identitySex) {
        const raw = identitySex[1].toLowerCase();
        const normalized = raw === 'man' ? 'Male' : raw === 'woman' ? 'Female' : this.toTitleCase(raw);
        return {
          value: normalized,
          status: 'extracted',
          source: `Stated in conversation: "${sentence}"`
        };
      }
    }
    return this.missingField<string>();
  }

  private extractComplaintAndDuration(sentences: string[]): {
    chiefComplaint: ClassifiedField<string>;
    duration: ClassifiedField<string>;
  } {
    let chiefComplaint: ClassifiedField<string> = this.missingField<string>();
    let duration: ClassifiedField<string> = this.missingField<string>();

    for (const sentence of sentences) {
      if (/^doctor\s*:/i.test(sentence)) {
        continue;
      }

      const clean = this.stripSpeakerLabel(sentence);
      // Skip pure introduction/age sentences
      if (/\bmy name is\b/i.test(clean) || /\byears?\s*old\b/i.test(clean)) {
        continue;
      }

      const complaintWithDuration = clean.match(
        /\b(?:i\s+have(?:\s+been\s+having)?|i\s+am\s+having|i'm\s+having|having|suffering\s+from|complaining\s+of|experiencing|chief\s+complaint\s*(?:is|:))\s+(?:a\s+|an\s+)?(.+?)(?:\s+(for\s+.+|since\s+.+))?$/i
      );

      if (complaintWithDuration) {
        const rawComplaint = complaintWithDuration[1]
          .replace(/[.!?]+$/, '')
          .trim();
        const rawDuration = complaintWithDuration[2]
          ? complaintWithDuration[2].replace(/[.!?]+$/, '').trim()
          : null;

        if (rawComplaint && chiefComplaint.status === 'missing') {
          chiefComplaint = {
            value: this.capitalizeFirst(rawComplaint),
            status: 'extracted',
            source: `Patient reported: "${sentence}"`
          };
        }

        if (rawDuration && duration.status === 'missing') {
          duration = {
            value: this.normalizeDurationText(rawDuration),
            status: 'extracted',
            source: `Duration mentioned in: "${sentence}"`
          };
        }
      }
    }

    // Fallback duration search across patient sentences if complaint and duration were in separate sentences
    if (duration.status === 'missing') {
      for (const sentence of sentences) {
        if (/^doctor\s*:/i.test(sentence)) {
          continue;
        }
        const clean = this.stripSpeakerLabel(sentence);
        const durMatch = clean.match(
          /\b((?:for\s+(?:the\s+past\s+)?(?:\d+|[a-z]+)\s+(?:hour|hours|day|days|week|weeks|month|months|year|years))|(?:since\s+(?:yesterday|today|this\s+morning|last\s+night|last\s+week|\d+\s+(?:day|days|week|weeks)\s+ago)))\b/i
        );
        if (durMatch) {
          duration = {
            value: this.normalizeDurationText(durMatch[1]),
            status: 'extracted',
            source: `Duration mentioned in: "${sentence}"`
          };
          break;
        }
      }
    }

    return { chiefComplaint, duration };
  }

  private extractVitals(sentences: string[]): {
    bp_systolic: ClassifiedField<number>;
    bp_diastolic: ClassifiedField<number>;
  } {
    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const bpMatch = clean.match(
        /\b(?:bp|blood\s+pressure)\s*(?:is|was|:)?\s*(\d{2,3})\s*(?:\/|over)\s*(\d{2,3})\b/i
      );
      if (bpMatch) {
        return {
          bp_systolic: {
            value: Number(bpMatch[1]),
            status: 'extracted',
            source: `BP recorded in: "${sentence}"`
          },
          bp_diastolic: {
            value: Number(bpMatch[2]),
            status: 'extracted',
            source: `BP recorded in: "${sentence}"`
          }
        };
      }
    }

    return {
      bp_systolic: this.missingField<number>(),
      bp_diastolic: this.missingField<number>()
    };
  }

  private extractHistory(sentences: string[]): ClassifiedField<string>[] {
    const items: ClassifiedField<string>[] = [];

    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const historyMatch = clean.match(
        /\b(?:history\s+of|known\s+case\s+of|past\s+history\s+of|allergic\s+to|allergy\s+to)\s+([^.!?]+)/i
      );
      if (historyMatch) {
        items.push({
          value: this.capitalizeFirst(historyMatch[1].trim()),
          status: 'extracted',
          source: `History mentioned in: "${sentence}"`
        });
      }
    }

    return items;
  }

  private extractMedications(sentences: string[]): MedicationItem[] {
    const meds: MedicationItem[] = [];

    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const lower = clean.toLowerCase();

      // Detect medication action keywords
      let action: MedicationAction | null = null;
      if (/\b(start|begin|initiate|prescribe|take)\b/i.test(lower)) {
        action = 'start';
      } else if (/\b(continue|keep\s+taking|resume)\b/i.test(lower)) {
        action = 'continue';
      } else if (/\b(stop|discontinue|avoid|hold)\b/i.test(lower)) {
        action = 'stop';
      }

      if (!action) {
        continue;
      }

      // Check whether this sentence actually discusses medication rather than follow-up or lifestyle
      const mentionsMedicationContext =
        /\b(medication|medicine|meds|tablet|tablets|capsule|capsules|syrup|mg|mcg|ml|iu|daily|twice|thrice|once|bd|tid|od|qid)\b/i.test(
          lower
        ) ||
        /\b(?:start|continue|stop|take)\s+[A-Z][a-z]+/.test(clean);

      if (!mentionsMedicationContext) {
        continue;
      }

      // Case: generic reference like "Continue your existing medication" without drug details
      if (/\b(?:existing|current|previous|same|your)\s+(?:medication|medications|medicine|medicines|meds)\b/i.test(lower)) {
        meds.push({
          name: this.missingField<string>(),
          dose: this.missingField<string>(),
          frequency: this.missingField<string>(),
          action: {
            value: action,
            status: 'extracted',
            source: `Doctor instructed: "${sentence}"`
          }
        });
        continue;
      }

      // Extract dose (e.g., "500 mg", "10mg", "5 ml")
      const doseMatch = clean.match(/\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|tablets?|capsules?|drops?))\b/i);
      const doseField: ClassifiedField<string> = doseMatch
        ? {
            value: doseMatch[1].replace(/\s+/g, ' ').trim(),
            status: 'extracted',
            source: `Dose mentioned in: "${sentence}"`
          }
        : this.missingField<string>();

      // Extract frequency (e.g., "twice daily", "once a day", "every 8 hours", "BD")
      const freqMatch = clean.match(
        /\b(once\s+(?:a\s+)?daily|twice\s+(?:a\s+)?daily|thrice\s+(?:a\s+)?daily|once\s+a\s+day|twice\s+a\s+day|three\s+times\s+a\s+day|every\s+\d+\s+hours?|at\s+night|at\s+bedtime|before\s+meals|after\s+meals|as\s+needed|od|bd|tid|qid|sos)\b/i
      );
      const freqField: ClassifiedField<string> = freqMatch
        ? {
            value: freqMatch[1].trim(),
            status: 'extracted',
            source: `Frequency mentioned in: "${sentence}"`
          }
        : this.missingField<string>();

      // Extract medication name following action verb up to dose/frequency
      const nameMatch = clean.match(
        /\b(?:start|begin|initiate|prescribe|take|continue|stop|discontinue)\s+(?:taking\s+)?([A-Za-z][A-Za-z0-9-]{1,40}(?:\s+[A-Za-z0-9-]{1,20})?)(?=\s+\d|\s+(?:once|twice|thrice|every|at|before|after|od|bd|tid|qid|daily)|[.!?]|$)/i
      );

      let medName: string | null = nameMatch ? nameMatch[1].trim() : null;
      if (medName && /^(?:your|the|this|that|medication|medicine|existing)$/i.test(medName)) {
        medName = null;
      }

      const nameField: ClassifiedField<string> = medName
        ? {
            value: this.toTitleCase(medName),
            status: 'extracted',
            source: `Medication named in: "${sentence}"`
          }
        : this.missingField<string>();

      meds.push({
        name: nameField,
        dose: doseField,
        frequency: freqField,
        action: {
          value: action,
          status: 'extracted',
          source: `Action mentioned in: "${sentence}"`
        }
      });
    }

    return meds;
  }

  private extractInvestigations(sentences: string[]): ClassifiedField<string>[] {
    const investigations: ClassifiedField<string>[] = [];

    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);
      const match = clean.match(
        /\b(?:order|advise|get|do|perform|recommend|check)\s+(?:a|an|the)?\s*([^.!?]*?\b(?:test|cbc|ecg|ekg|x-ray|xray|mri|ct\s*scan|ultrasound|blood\s+work|panel|hba1c|lipid\s+profile|urine\s+routine)\b[^.!?]*)/i
      );
      if (match) {
        investigations.push({
          value: this.capitalizeFirst(match[1].trim()),
          status: 'extracted',
          source: `Investigation advised in: "${sentence}"`
        });
      }
    }

    return investigations;
  }

  private extractDiagnosis(sentences: string[]): DiagnosisItem[] {
    const diagnoses: DiagnosisItem[] = [];

    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);

      const suspectedMatch = clean.match(
        /\b(?:suspect(?:ed|ing)?|likely|possible|probable|rule\s+out|provisional\s+diagnosis\s*(?:is|:)?)\s+([^.!?]+)/i
      );
      if (suspectedMatch) {
        diagnoses.push({
          name: {
            value: this.capitalizeFirst(suspectedMatch[1].trim()),
            status: 'inferred',
            source: `Suspected in conversation: "${sentence}"`,
            ambiguous: true,
            review_note: 'Suspected diagnosis requires doctor confirmation.',
            confirmed: false
          },
          certainty: 'suspected'
        });
        continue;
      }

      const confirmedMatch = clean.match(
        /\b(?:confirmed\s+diagnosis\s*(?:is|:)?|diagnosis\s*(?:is|:)|diagnosed\s+with)\s+([^.!?]+)/i
      );
      if (confirmedMatch) {
        diagnoses.push({
          name: {
            value: this.capitalizeFirst(confirmedMatch[1].trim()),
            status: 'extracted',
            source: `Diagnosis stated in: "${sentence}"`,
            confirmed: true
          },
          certainty: 'confirmed'
        });
      }
    }

    return diagnoses;
  }

  private extractFollowUpPhrase(
    sentences: string[]
  ): { phrase: string; source: string } | null {
    for (const sentence of sentences) {
      const clean = this.stripSpeakerLabel(sentence);

      // Look for doctor follow-up instructions
      const match = clean.match(
        /\b(?:visit\s+me|come\s+back|follow[\s-]?up|review|see\s+me|return)\s+(?:on\s+|in\s+|after\s+)?(.+?)(?:[.!?]|$)/i
      );
      if (match && match[1]) {
        // Re-include preposition like "after five days" if present in sentence
        const fullPhraseMatch = clean.match(
          /\b(?:visit\s+me|come\s+back|follow[\s-]?up|review|see\s+me|return)\s+((?:after|in|on|next|this)?\s*[^.!?]+)/i
        );
        const rawPhrase = (fullPhraseMatch ? fullPhraseMatch[1] : match[1]).trim();
        if (rawPhrase) {
          return {
            phrase: this.capitalizeFirst(rawPhrase),
            source: `Doctor requested follow-up: "${sentence}"`
          };
        }
      }
    }
    return null;
  }

  private normalizeDurationText(rawDuration: string): string {
    const cleaned = rawDuration.trim();
    // Convert "for three days" -> "3 days" while preserving "since yesterday"
    const forMatch = cleaned.match(/^for\s+(.+)$/i);
    if (forMatch) {
      let body = forMatch[1].trim();
      for (const [word, digit] of Object.entries(this.wordNumbers)) {
        body = body.replace(new RegExp(`\\b${word}\\b`, 'gi'), digit);
      }
      return body;
    }
    return this.capitalizeFirst(cleaned);
  }

  private missingField<T>(): ClassifiedField<T> {
    return {
      value: null,
      status: 'missing',
      source: null
    };
  }

  private capitalizeFirst(text: string): string {
    if (!text) return text;
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  private toTitleCase(text: string): string {
    return text
      .split(/\s+/)
      .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : ''))
      .join(' ');
  }
}
