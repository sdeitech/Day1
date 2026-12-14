import { Injectable, inject } from '@angular/core';
import {
  AiProviderConfig,
  ConsultationExtraction,
  DiagnosisCertainty,
  DiagnosisItem,
  ExtractedField,
  ExtractionStatus,
  ExtractionSummary,
  FollowUpDateField,
  HistoryItem,
  InvestigationItem,
  MedicationAction,
  MedicationItem,
} from '../models/consultation.model';
import { DateInferenceService } from './date-inference.service';
import { JsonValidationService } from './json-validation.service';

/**
 * Service responsible for reading a doctor-patient conversation and returning
 * structured clinical JSON separated into Extracted, Inferred, and Missing fields.
 *
 * Supports:
 * 1. Mock mode (default): Runs entirely in-browser with no API key using transparent rules.
 * 2. Live AI provider mode (Gemini / OpenAI): Sends an extraction prompt directly from the
 *    browser for experimentation with non-sensitive sample data only.
 */
@Injectable({
  providedIn: 'root',
})
export class AiExtractionService {
  private readonly dateInferenceService = inject(DateInferenceService);
  private readonly jsonValidationService = inject(JsonValidationService);

  private readonly wordToNumberMap: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    fourteen: 14,
    fifteen: 15,
    twenty: 20,
    thirty: 30,
  };

  /**
   * Main entry point used by both Text Input and Voice Input.
   */
  async extractFromConversation(
    conversationText: string,
    consultationDate: string,
    providerConfig: AiProviderConfig = { mode: 'mock' }
  ): Promise<ConsultationExtraction> {
    const cleanedText = conversationText.trim();
    if (!cleanedText) {
      throw new Error('Conversation text cannot be empty.');
    }

    let rawExtraction: ConsultationExtraction;

    if (providerConfig.mode === 'mock') {
      rawExtraction = this.runLocalMockExtraction(cleanedText);
    } else if (providerConfig.mode === 'gemini') {
      rawExtraction = await this.callGeminiProvider(
        cleanedText,
        consultationDate,
        providerConfig
      );
    } else if (providerConfig.mode === 'openai') {
      rawExtraction = await this.callOpenAiProvider(
        cleanedText,
        consultationDate,
        providerConfig
      );
    } else {
      throw new Error(`Unsupported AI provider mode: ${providerConfig.mode}`);
    }

    // Ensure every required property exists, infer relative dates, and validate JSON.
    const normalized = this.normalizeExtractionStructure(rawExtraction);
    normalized.follow_up_date = this.dateInferenceService.resolveFollowUpDate(
      normalized.follow_up_date,
      consultationDate
    );
    normalized.extraction_summary = this.buildExtractionSummary(normalized);

    const validation = this.jsonValidationService.validate(normalized);
    if (!validation.isValid) {
      throw new Error(`Extracted JSON failed validation: ${validation.errors.join(' ')}`);
    }

    return normalized;
  }

  /**
   * Builds the system + user prompt sent to external LLM providers.
   */
  buildExtractionPrompt(conversationText: string, consultationDate: string): string {
    return `You are a Clinical Consultation AI Agent.
Read the doctor-patient conversation below and extract structured clinical data as valid JSON ONLY.

Consultation date: ${consultationDate}

STRICT CLASSIFICATION RULES:
1. "extracted": Explicitly mentioned in the conversation. Include a short "source" quote or explanation.
2. "inferred": Reliably derived from context or calculations (such as relative follow-up dates). Never mark inferred values as confirmed; set "actual_date": null when only a date range is given.
3. "missing": Not mentioned and not reliably derivable. Set "value": null and "source": null. Never guess or invent data.
4. For medications, extract name, dose, frequency, and action ("start" | "continue" | "stop"). If a medication is mentioned without dose/name/frequency (e.g. "Continue your existing medication"), keep missing subfields as value: null and status: "missing".
5. For diagnosis, distinguish between "suspected" and "confirmed" in the "certainty" field.

Return JSON matching this exact structure:
{
  "patient_name": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
  "patient_id": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
  "age": { "value": number | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
  "sex": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
  "chief_complaint": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
  "duration": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
  "follow_up_date": {
    "original_phrase": string | null,
    "start_date": string | null,
    "end_date": string | null,
    "actual_date": string | null,
    "status": "extracted" | "inferred" | "missing",
    "source": string | null
  },
  "medications": [
    {
      "name": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
      "dose": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
      "frequency": { "value": string | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
      "action": { "value": "start" | "continue" | "stop" | null, "status": "extracted" | "inferred" | "missing", "source": string | null }
    }
  ],
  "history": [
    { "condition": string, "status": "extracted" | "inferred" | "missing", "source": string | null }
  ],
  "investigations": [
    { "name": string, "status": "extracted" | "inferred" | "missing", "source": string | null }
  ],
  "diagnosis": [
    { "name": string, "certainty": "suspected" | "confirmed", "status": "extracted" | "inferred" | "missing", "source": string | null }
  ],
  "vitals": {
    "bp_systolic": { "value": number | null, "status": "extracted" | "inferred" | "missing", "source": string | null },
    "bp_diastolic": { "value": number | null, "status": "extracted" | "inferred" | "missing", "source": string | null }
  },
  "extraction_summary": {
    "extracted": string[],
    "inferred": string[],
    "missing": string[]
  }
}

Conversation:
"""
${conversationText}
"""`;
  }

  /**
   * Optional browser-only Gemini API provider.
   * NOTE: Only use with non-sensitive sample data and a user-provided test key.
   */
  private async callGeminiProvider(
    conversationText: string,
    consultationDate: string,
    config: AiProviderConfig
  ): Promise<ConsultationExtraction> {
    const apiKey = config.apiKey?.trim();
    if (!apiKey) {
      throw new Error('Please enter a Gemini API key or switch to Mock AI mode.');
    }

    const model = config.model || 'gemini-2.0-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = this.buildExtractionPrompt(conversationText, consultationDate);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Gemini API request failed (${response.status}): ${errorText}`);
    }

    const payload = await response.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini API returned an empty response.');
    }

    return this.parseAiJsonResponse(rawText);
  }

  /**
   * Optional browser-only OpenAI-compatible provider.
   * NOTE: Only use with non-sensitive sample data and a user-provided test key.
   */
  private async callOpenAiProvider(
    conversationText: string,
    consultationDate: string,
    config: AiProviderConfig
  ): Promise<ConsultationExtraction> {
    const apiKey = config.apiKey?.trim();
    if (!apiKey) {
      throw new Error('Please enter an OpenAI API key or switch to Mock AI mode.');
    }

    const model = config.model || 'gpt-4o-mini';
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You extract clinical consultation details into strict JSON with extracted, inferred, and missing classifications.',
          },
          {
            role: 'user',
            content: this.buildExtractionPrompt(conversationText, consultationDate),
          },
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI API request failed (${response.status}): ${errorText}`);
    }

    const payload = await response.json();
    const rawText = payload?.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new Error('OpenAI API returned an empty response.');
    }

    return this.parseAiJsonResponse(rawText);
  }

  /**
   * Extracts JSON safely even if an AI model wraps it in markdown fences.
   */
  parseAiJsonResponse(rawText: string): ConsultationExtraction {
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    try {
      return JSON.parse(cleaned) as ConsultationExtraction;
    } catch {
      throw new Error('AI response could not be parsed as valid JSON.');
    }
  }

  /**
   * Local rule-based extraction engine (Mock AI mode) so the app runs offline
   * without an API key and processes arbitrary conversation text dynamically.
   */
  private runLocalMockExtraction(text: string): ConsultationExtraction {
    const patientName = this.extractPatientName(text);
    const patientId = this.extractPatientId(text);
    const age = this.extractAge(text);
    const sex = this.extractSex(text);
    const { chiefComplaint, duration } = this.extractComplaintAndDuration(text);
    const { bpSystolic, bpDiastolic } = this.extractVitals(text);
    const history = this.extractHistory(text);
    const medications = this.extractMedications(text);
    const investigations = this.extractInvestigations(text);
    const diagnosis = this.extractDiagnosis(text);
    const followUpDate = this.extractFollowUpPhrase(text);

    return {
      patient_name: patientName,
      patient_id: patientId,
      age,
      sex,
      chief_complaint: chiefComplaint,
      duration,
      follow_up_date: followUpDate,
      medications,
      history,
      investigations,
      diagnosis,
      vitals: {
        bp_systolic: bpSystolic,
        bp_diastolic: bpDiastolic,
      },
      extraction_summary: {
        extracted: [],
        inferred: [],
        missing: [],
      },
    };
  }

  private extractPatientName(text: string): ExtractedField<string> {
    const patterns = [
      /(?:my name is|patient name is|name is|patient name:|name:)\s*([A-Za-z]+(?:\s+[A-Za-z]+)?)/i,
      /(?:^|\n)\s*[Pp]atient:\s*(?:[Ii] am|[Ii]'m)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?=[.,;\n]|$)/,
    ];

    const blockedWords = new Set([
      'having',
      'feeling',
      'suffering',
      'experiencing',
      'getting',
      'years',
      'old',
      'male',
      'female',
      'sick',
      'ill',
      'fever',
      'pain',
      'headache',
    ]);

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        const rawCandidate = match[1].trim();
        const words = rawCandidate.toLowerCase().split(/\s+/);
        const hasBlockedWord = words.some((word) => blockedWords.has(word));
        if (!hasBlockedWord) {
          const candidate = this.toTitleCase(rawCandidate);
          return this.extractedField(
            candidate,
            `Mentioned in conversation: "${match[0].trim()}"`
          );
        }
      }
    }

    return this.missingField<string>();
  }

  private extractPatientId(text: string): ExtractedField<string> {
    const match = text.match(
      /(?:patient\s*id(?:\s*is)?|id\s*(?:is|:)|mrn(?:\s*is|:)?)\s*[:#-]?\s*([A-Za-z0-9-]{2,20})/i
    );
    if (match && match[1]) {
      return this.extractedField(
        match[1].trim(),
        `Mentioned in conversation: "${match[0].trim()}"`
      );
    }
    return this.missingField<string>();
  }

  private extractAge(text: string): ExtractedField<number> {
    const patterns = [
      /(?:i am|i'm|age(?:\s*is|:)?)\s*(\d{1,3})\s*(?:years?\s*old|yrs?\s*old|years?|yrs?|yo)?\b/i,
      /\b(\d{1,3})\s*(?:years?\s*old|yrs?\s*old|yo)\b/i,
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        const parsedAge = Number(match[1]);
        if (!Number.isNaN(parsedAge) && parsedAge > 0 && parsedAge < 130) {
          return this.extractedField(
            parsedAge,
            `Mentioned in conversation: "${match[0].trim()}"`
          );
        }
      }
    }

    return this.missingField<number>();
  }

  private extractSex(text: string): ExtractedField<string> {
    const explicitMatch = text.match(
      /(?:sex|gender)\s*(?:is|:)?\s*(male|female|other|m|f)\b/i
    );
    if (explicitMatch && explicitMatch[1]) {
      const normalized = this.normalizeSexValue(explicitMatch[1]);
      return this.extractedField(
        normalized,
        `Mentioned in conversation: "${explicitMatch[0].trim()}"`
      );
    }

    const standaloneMatch = text.match(/\b(male|female)\b/i);
    if (standaloneMatch && standaloneMatch[1]) {
      return this.extractedField(
        this.normalizeSexValue(standaloneMatch[1]),
        `Mentioned in conversation: "${standaloneMatch[0].trim()}"`
      );
    }

    return this.missingField<string>();
  }

  private normalizeSexValue(raw: string): string {
    const lower = raw.toLowerCase();
    if (lower === 'm' || lower === 'male') return 'Male';
    if (lower === 'f' || lower === 'female') return 'Female';
    return this.toTitleCase(raw);
  }

  private extractComplaintAndDuration(text: string): {
    chiefComplaint: ExtractedField<string>;
    duration: ExtractedField<string>;
  } {
    let chiefComplaint = this.missingField<string>();
    let duration = this.missingField<string>();

    // Match common symptom statements such as "I have a headache for three days"
    // or "I am having fever" or "I have stomach pain since yesterday".
    const complaintPatterns = [
      /(?:i have(?:\s+got)?|i am having|i'm having|suffering from|complaining of|chief complaint(?:\s*is|:)?|presenting with)\s+(?:a\s+|an\s+|severe\s+|mild\s+|bad\s+)?([a-z][a-z\s]{1,45}?)(?=\s+(?:for|since)\b|[.,;\n]|$)/i,
      /Patient:\s*(?:I have|Having)\s+(?:a\s+|an\s+)?([a-z][a-z\s]{1,45}?)(?=\s+(?:for|since)\b|[.,;\n]|$)/i,
    ];

    for (const pattern of complaintPatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        const cleanedComplaint = match[1]
          .replace(/\b(painful|right now|today)\b/gi, '')
          .trim();
        if (cleanedComplaint.length >= 3) {
          chiefComplaint = this.extractedField(
            this.capitalizeFirst(cleanedComplaint),
            `Patient reported: "${match[0].trim()}"`
          );
          break;
        }
      }
    }

    // Match explicit duration phrases like "for three days", "for 5 days", "since yesterday".
    const durationPatterns = [
      /\bfor\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty|thirty)\s+(hours?|days?|weeks?|months?|years?)\b/i,
      /\b(since\s+(?:yesterday|today|this morning|last night|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+\s+(?:days?|weeks?|months?)\s+ago))\b/i,
    ];

    for (const pattern of durationPatterns) {
      const match = text.match(pattern);
      if (match) {
        if (match[2]) {
          const numericPart = this.parseSpokenOrDigitNumber(match[1]);
          const unit = match[2].toLowerCase();
          const formatted = `${numericPart} ${unit}`;
          duration = this.extractedField(
            formatted,
            `Mentioned duration: "${match[0].trim()}"`
          );
        } else if (match[1]) {
          duration = this.extractedField(
            match[1].trim(),
            `Mentioned duration: "${match[0].trim()}"`
          );
        }
        break;
      }
    }

    return { chiefComplaint, duration };
  }

  private extractVitals(text: string): {
    bpSystolic: ExtractedField<number>;
    bpDiastolic: ExtractedField<number>;
  } {
    const bpMatch = text.match(
      /(?:bp|blood\s*pressure)(?:\s*is|\s*[:=])?\s*(\d{2,3})\s*(?:\/|over)\s*(\d{2,3})/i
    );

    if (bpMatch && bpMatch[1] && bpMatch[2]) {
      const sys = Number(bpMatch[1]);
      const dia = Number(bpMatch[2]);
      return {
        bpSystolic: this.extractedField(sys, `Mentioned BP: "${bpMatch[0].trim()}"`),
        bpDiastolic: this.extractedField(dia, `Mentioned BP: "${bpMatch[0].trim()}"`),
      };
    }

    return {
      bpSystolic: this.missingField<number>(),
      bpDiastolic: this.missingField<number>(),
    };
  }

  private extractHistory(text: string): HistoryItem[] {
    const items: HistoryItem[] = [];
    const seen = new Set<string>();

    const historyPatterns = [
      /(?:history of|known case of|diagnosed earlier with|past medical history of|allergic to)\s+([^.,;\n]+)/gi,
    ];

    for (const pattern of historyPatterns) {
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text)) !== null) {
        const rawConditions = match[1].split(/\s*(?:,|and)\s*/i);
        for (const cond of rawConditions) {
          const trimmed = cond.trim();
          if (trimmed && !seen.has(trimmed.toLowerCase())) {
            seen.add(trimmed.toLowerCase());
            items.push({
              condition: this.capitalizeFirst(trimmed),
              status: 'extracted',
              source: `Mentioned in history: "${match[0].trim()}"`,
            });
          }
        }
      }
    }

    return items;
  }

  private extractMedications(text: string): MedicationItem[] {
    const medications: MedicationItem[] = [];
    const sentences = text.split(/(?<=[.!?\n])\s+/);

    for (const sentence of sentences) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;

      // Case 1: Ambiguous continuation like "Continue your existing medication."
      const genericContinueMatch = trimmed.match(
        /\b(continue|stop)\s+(?:your\s+)?(?:existing|current|previous|same)\s+medications?\b/i
      );
      if (genericContinueMatch) {
        const actionValue = genericContinueMatch[1].toLowerCase() as MedicationAction;
        medications.push({
          name: {
            value: null,
            status: 'missing',
            source: null,
            needs_review: true,
          },
          dose: {
            value: null,
            status: 'missing',
            source: null,
            needs_review: true,
          },
          frequency: {
            value: null,
            status: 'missing',
            source: null,
            needs_review: true,
          },
          action: {
            value: actionValue,
            status: 'extracted',
            source: `Mentioned action: "${trimmed}"`,
            needs_review: true,
          },
        });
        continue;
      }

      // Case 2: Specific medication directive like "Start Paracetamol 500 mg twice daily."
      const medMatch = trimmed.match(
        /\b(start|continue|stop|take|prescribe)\s+([A-Z]?[a-zA-Z-]+)(?:\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|tablets?|tabs?|capsules?|caps?)))?(?:\s+(once daily|twice daily|thrice daily|three times a day|twice a day|once a day|every \d+ hours?|at bedtime|od|bd|tid|qid|sos|as needed))?/i
      );

      if (medMatch && medMatch[2]) {
        const rawAction = medMatch[1].toLowerCase();
        const normalizedAction: MedicationAction =
          rawAction === 'continue'
            ? 'continue'
            : rawAction === 'stop'
            ? 'stop'
            : 'start';

        const medName = medMatch[2].trim();
        // Avoid false positives like "take rest" or "start walking".
        const nonMedWords = ['rest', 'water', 'fluids', 'care', 'walking', 'sleep', 'test'];
        if (nonMedWords.includes(medName.toLowerCase())) {
          continue;
        }

        const doseValue = medMatch[3]?.trim() || null;
        const freqValue = medMatch[4]?.trim() || null;

        medications.push({
          name: this.extractedField(
            this.capitalizeFirst(medName),
            `Mentioned medication: "${medMatch[0].trim()}"`
          ),
          dose: doseValue
            ? this.extractedField(doseValue, `Mentioned dose: "${medMatch[0].trim()}"`)
            : { value: null, status: 'missing', source: null, needs_review: true },
          frequency: freqValue
            ? this.extractedField(freqValue, `Mentioned frequency: "${medMatch[0].trim()}"`)
            : { value: null, status: 'missing', source: null, needs_review: true },
          action: this.extractedField(
            normalizedAction,
            `Mentioned action: "${medMatch[1].trim()}"`
          ),
        });
      }
    }

    return medications;
  }

  private extractInvestigations(text: string): InvestigationItem[] {
    const investigations: InvestigationItem[] = [];
    const seen = new Set<string>();

    const pattern =
      /\b(?:order|advise|get|do|perform|recommend)\s+(?:a\s+|an\s+)?((?:cbc|complete blood count|blood test|urine test|x-ray(?:\s+[a-z]+)?|mri(?:\s+[a-z]+)?|ct scan(?:\s+[a-z]+)?|ecg|ekg|ultrasound|lft|kft|blood sugar|sugar test))/gi;

    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const testName = match[1].trim();
      if (!seen.has(testName.toLowerCase())) {
        seen.add(testName.toLowerCase());
        investigations.push({
          name: testName,
          status: 'extracted',
          source: `Mentioned investigation: "${match[0].trim()}"`,
        });
      }
    }

    return investigations;
  }

  private extractDiagnosis(text: string): DiagnosisItem[] {
    const diagnoses: DiagnosisItem[] = [];
    const seen = new Set<string>();

    // Distinguish suspected vs confirmed diagnoses explicitly.
    const suspectedPattern =
      /\b(?:suspected|possible|likely|probable|rule out|looks like|could be|may be)\s+([a-z][a-z\s]{2,40}?)(?=[.,;\n]|$)/gi;
    let match: RegExpExecArray | null;
    while ((match = suspectedPattern.exec(text)) !== null) {
      const name = this.capitalizeFirst(match[1].trim());
      if (!seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        diagnoses.push({
          name,
          certainty: 'suspected',
          status: 'extracted',
          source: `Doctor noted suspected diagnosis: "${match[0].trim()}"`,
          needs_review: true,
        });
      }
    }

    const confirmedPattern =
      /\b(?:confirmed diagnosis(?:\s*of|\s*is|:)?|diagnosed with|diagnosis(?:\s*is|:)|impression(?:\s*is|:))\s+([a-z][a-z\s]{2,40}?)(?=[.,;\n]|$)/gi;
    while ((match = confirmedPattern.exec(text)) !== null) {
      const name = this.capitalizeFirst(match[1].trim());
      if (!seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        diagnoses.push({
          name,
          certainty: 'confirmed',
          status: 'extracted',
          source: `Doctor noted confirmed diagnosis: "${match[0].trim()}"`,
        });
      }
    }

    return diagnoses;
  }

  /**
   * Captures the raw follow-up phrase from the conversation.
   * Date calculation is handled separately by DateInferenceService.
   */
  private extractFollowUpPhrase(text: string): FollowUpDateField {
    const followUpPatterns = [
      /\b(?:visit me|come back|follow[\s-]?up|see me|return)\s+(?:on\s+|in\s+|after\s+)?(next week|next month|tomorrow|after\s+(?:\d+|one|two|three|four|five|six|seven|ten|fourteen)\s+(?:days?|weeks?|months?)|in\s+(?:\d+|one|two|three|four|five|six|seven|ten|fourteen)\s+(?:days?|weeks?|months?)|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[a-z]+\s+\d{4})/i,
      /\b(next week|tomorrow|after\s+(?:\d+|one|two|three|four|five|six|seven|ten|fourteen)\s+(?:days?|weeks?|months?))\b/i,
    ];

    for (const pattern of followUpPatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        return {
          original_phrase: this.capitalizeFirst(match[1].trim()),
          start_date: null,
          end_date: null,
          actual_date: null,
          status: 'inferred',
          source: `Follow-up mentioned: "${match[0].trim()}"`,
          confirmed: false,
          needs_review: true,
        };
      }
    }

    return {
      original_phrase: null,
      start_date: null,
      end_date: null,
      actual_date: null,
      status: 'missing',
      source: null,
    };
  }

  /**
   * Ensures every expected key is present on the extraction object.
   */
  normalizeExtractionStructure(data: Partial<ConsultationExtraction>): ConsultationExtraction {
    const emptyField = <T>(): ExtractedField<T> => ({
      value: null,
      status: 'missing',
      source: null,
    });

    const ensureField = <T>(field?: Partial<ExtractedField<T>>): ExtractedField<T> => {
      if (!field) return emptyField<T>();
      const value = field.value === undefined ? null : field.value;
      const status: ExtractionStatus =
        field.status === 'extracted' || field.status === 'inferred' || field.status === 'missing'
          ? field.status
          : value === null
          ? 'missing'
          : 'extracted';

      return {
        value,
        status,
        source: field.source ?? null,
        confirmed: field.confirmed,
        needs_review: field.needs_review ?? status === 'inferred',
      };
    };

    const followUp = data.follow_up_date;
    const normalizedFollowUp: FollowUpDateField = followUp
      ? {
          original_phrase: followUp.original_phrase ?? null,
          start_date: followUp.start_date ?? null,
          end_date: followUp.end_date ?? null,
          actual_date: followUp.actual_date ?? null,
          status: followUp.status ?? (followUp.original_phrase ? 'inferred' : 'missing'),
          source: followUp.source ?? null,
          confirmed: followUp.confirmed ?? false,
          needs_review:
            followUp.needs_review ?? (followUp.status === 'inferred' ? true : false),
        }
      : {
          original_phrase: null,
          start_date: null,
          end_date: null,
          actual_date: null,
          status: 'missing',
          source: null,
        };

    const medications: MedicationItem[] = Array.isArray(data.medications)
      ? data.medications.map((med) => ({
          name: ensureField<string>(med?.name),
          dose: ensureField<string>(med?.dose),
          frequency: ensureField<string>(med?.frequency),
          action: ensureField<MedicationAction>(med?.action),
        }))
      : [];

    const history: HistoryItem[] = Array.isArray(data.history)
      ? data.history.map((item) => ({
          condition: item?.condition ?? '',
          status: item?.status ?? 'extracted',
          source: item?.source ?? null,
          confirmed: item?.confirmed,
          needs_review: item?.needs_review,
        }))
      : [];

    const investigations: InvestigationItem[] = Array.isArray(data.investigations)
      ? data.investigations.map((item) => ({
          name: item?.name ?? '',
          status: item?.status ?? 'extracted',
          source: item?.source ?? null,
          confirmed: item?.confirmed,
          needs_review: item?.needs_review,
        }))
      : [];

    const diagnosis: DiagnosisItem[] = Array.isArray(data.diagnosis)
      ? data.diagnosis.map((item) => ({
          name: item?.name ?? '',
          certainty: (item?.certainty === 'confirmed' ? 'confirmed' : 'suspected') as DiagnosisCertainty,
          status: item?.status ?? 'extracted',
          source: item?.source ?? null,
          confirmed: item?.confirmed,
          needs_review: item?.needs_review ?? item?.certainty === 'suspected',
        }))
      : [];

    return {
      patient_name: ensureField<string>(data.patient_name),
      patient_id: ensureField<string>(data.patient_id),
      age: ensureField<number>(data.age),
      sex: ensureField<string>(data.sex),
      chief_complaint: ensureField<string>(data.chief_complaint),
      duration: ensureField<string>(data.duration),
      follow_up_date: normalizedFollowUp,
      medications,
      history,
      investigations,
      diagnosis,
      vitals: {
        bp_systolic: ensureField<number>(data.vitals?.bp_systolic),
        bp_diastolic: ensureField<number>(data.vitals?.bp_diastolic),
      },
      extraction_summary: {
        extracted: [],
        inferred: [],
        missing: [],
      },
    };
  }

  /**
   * Builds consistent summary buckets across every field in the extraction object.
   */
  buildExtractionSummary(data: ConsultationExtraction): ExtractionSummary {
    const summary: ExtractionSummary = {
      extracted: [],
      inferred: [],
      missing: [],
    };

    const addFieldStatus = (label: string, status: ExtractionStatus) => {
      summary[status].push(label);
    };

    addFieldStatus('patient_name', data.patient_name.status);
    addFieldStatus('patient_id', data.patient_id.status);
    addFieldStatus('age', data.age.status);
    addFieldStatus('sex', data.sex.status);
    addFieldStatus('chief_complaint', data.chief_complaint.status);
    addFieldStatus('duration', data.duration.status);
    addFieldStatus('vitals.bp_systolic', data.vitals.bp_systolic.status);
    addFieldStatus('vitals.bp_diastolic', data.vitals.bp_diastolic.status);
    addFieldStatus('follow_up_date', data.follow_up_date.status);

    data.medications.forEach((med, index) => {
      const prefix = `medications[${index}]`;
      addFieldStatus(`${prefix}.name`, med.name.status);
      addFieldStatus(`${prefix}.dose`, med.dose.status);
      addFieldStatus(`${prefix}.frequency`, med.frequency.status);
      addFieldStatus(`${prefix}.action`, med.action.status);
    });

    if (data.history.length === 0) {
      addFieldStatus('history', 'missing');
    } else {
      data.history.forEach((item, index) => {
        addFieldStatus(`history[${index}]: ${item.condition}`, item.status);
      });
    }

    if (data.investigations.length === 0) {
      addFieldStatus('investigations', 'missing');
    } else {
      data.investigations.forEach((item, index) => {
        addFieldStatus(`investigations[${index}]: ${item.name}`, item.status);
      });
    }

    if (data.diagnosis.length === 0) {
      addFieldStatus('diagnosis', 'missing');
    } else {
      data.diagnosis.forEach((item, index) => {
        addFieldStatus(
          `diagnosis[${index}] (${item.certainty}): ${item.name}`,
          item.status
        );
      });
    }

    return summary;
  }

  private extractedField<T>(value: T, source: string): ExtractedField<T> {
    return { value, status: 'extracted', source };
  }

  private missingField<T>(): ExtractedField<T> {
    return { value: null, status: 'missing', source: null };
  }

  private parseSpokenOrDigitNumber(token: string): number {
    const lower = token.toLowerCase();
    if (this.wordToNumberMap[lower] !== undefined) {
      return this.wordToNumberMap[lower];
    }
    const parsed = Number(token);
    return Number.isNaN(parsed) ? 1 : parsed;
  }

  private capitalizeFirst(value: string): string {
    if (!value) return value;
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  private toTitleCase(value: string): string {
    return value
      .split(/\s+/)
      .map((part) => this.capitalizeFirst(part.toLowerCase()))
      .join(' ');
  }
}
