import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AIExtractionConfig,
  AIProviderMode,
  ConsultationExtraction,
  ConsultationReviewState
} from '../../models/consultation.model';
import { AIExtractionService } from '../../services/ai-extraction.service';
import { DateInferenceService } from '../../services/date-inference.service';
import { ExtractionResultComponent } from '../extraction-result/extraction-result.component';
import { VoiceInputComponent } from '../voice-input/voice-input.component';

/**
 * Main orchestrator component for the Clinical Consultation AI Agent.
 * Supports both typed text input and browser Web Speech API voice input,
 * feeding both through the exact same AI extraction & validation workflow.
 */
@Component({
  selector: 'app-consultation',
  standalone: true,
  imports: [CommonModule, FormsModule, VoiceInputComponent, ExtractionResultComponent],
  templateUrl: './consultation.component.html',
  styleUrl: './consultation.component.css'
})
export class ConsultationComponent {
  inputMode: 'text' | 'voice' = 'text';
  conversationText = '';
  consultationDate: string;

  aiConfig: AIExtractionConfig = {
    mode: 'mock',
    apiKey: '',
    model: 'gpt-4o-mini'
  };

  isAnalyzing = false;
  errorMessage: string | null = null;
  warnings: string[] = [];

  extractionResult: ConsultationExtraction | null = null;
  missingRequiredFields: string[] = [];
  reviewState: ConsultationReviewState;

  readonly sampleConversations = [
    {
      label: 'Example 1 (Rahul / Paracetamol / Next week)',
      text:
        'Patient: My name is Rahul. I am 35 years old. I have a headache for three days.\n' +
        'Doctor: Start Paracetamol 500 mg twice daily. Visit me next week.'
    },
    {
      label: 'Example 2 (Stomach pain / Continue meds / 5 days)',
      text:
        'Patient: I have stomach pain since yesterday.\n' +
        'Doctor: Continue your existing medication. Come back after five days.'
    },
    {
      label: 'Example 3 (Fever only)',
      text: 'Patient: I am having fever.'
    }
  ];

  constructor(
    private readonly aiExtractionService: AIExtractionService,
    private readonly dateInferenceService: DateInferenceService
  ) {
    this.consultationDate = this.dateInferenceService.getTodayIsoDate();
    this.reviewState = {
      consultationDate: this.consultationDate,
      approved: false,
      approvedAt: null,
      doctorNotes: ''
    };
  }

  onProviderModeChange(mode: AIProviderMode): void {
    this.aiConfig.mode = mode;
    if (mode === 'openai' && (!this.aiConfig.model || this.aiConfig.model.startsWith('gemini'))) {
      this.aiConfig.model = 'gpt-4o-mini';
    } else if (mode === 'gemini' && (!this.aiConfig.model || this.aiConfig.model.startsWith('gpt'))) {
      this.aiConfig.model = 'gemini-2.0-flash';
    }
  }

  loadSample(sampleText: string): void {
    this.inputMode = 'text';
    this.conversationText = sampleText;
    this.errorMessage = null;
  }

  /**
   * Shared extraction pipeline called by both Text Input and Voice Input.
   */
  async analyzeConversation(inputText?: string): Promise<void> {
    const textToProcess = (inputText ?? this.conversationText).trim();
    if (inputText !== undefined) {
      this.conversationText = inputText;
    }

    this.isAnalyzing = true;
    this.errorMessage = null;
    this.warnings = [];

    try {
      const validationResult = await this.aiExtractionService.extractConsultation(
        textToProcess,
        this.consultationDate,
        this.aiConfig
      );

      if (!validationResult.valid) {
        this.errorMessage = validationResult.errors.join(' ');
        this.extractionResult = null;
        return;
      }

      this.extractionResult = validationResult.data;
      this.warnings = validationResult.warnings;
      this.missingRequiredFields = validationResult.missingRequiredFields;
      // Never auto-approve: always reset approval state on new extraction
      this.reviewState = {
        consultationDate: this.consultationDate,
        approved: false,
        approvedAt: null,
        doctorNotes: ''
      };
    } catch (error) {
      this.errorMessage =
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred during consultation extraction.';
      this.extractionResult = null;
    } finally {
      this.isAnalyzing = false;
    }
  }

  onExtractionChanged(updated: ConsultationExtraction): void {
    this.extractionResult = updated;
  }

  onApprovalChanged(updatedReview: ConsultationReviewState): void {
    this.reviewState = updatedReview;
  }
}
