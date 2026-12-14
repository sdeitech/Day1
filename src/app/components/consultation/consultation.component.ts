import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AiProviderConfig,
  AiProviderMode,
  ConsultationExtraction,
  ConsultationReviewState,
  ValidationResult,
} from '../../models/consultation.model';
import { AiExtractionService } from '../../services/ai-extraction.service';
import { JsonValidationService } from '../../services/json-validation.service';
import { ExtractionResultComponent } from '../extraction-result/extraction-result.component';
import { VoiceInputComponent } from '../voice-input/voice-input.component';

interface SampleConversation {
  title: string;
  text: string;
}

/**
 * Main container component for the Clinical Consultation AI Agent.
 * Handles text/voice input, consultation date, AI provider selection, and doctor review.
 */
@Component({
  selector: 'app-consultation',
  standalone: true,
  imports: [CommonModule, FormsModule, ExtractionResultComponent, VoiceInputComponent],
  templateUrl: './consultation.component.html',
  styleUrl: './consultation.component.css',
})
export class ConsultationComponent {
  private readonly aiExtractionService = inject(AiExtractionService);
  private readonly jsonValidationService = inject(JsonValidationService);

  inputMode: 'text' | 'voice' = 'text';
  conversationText = '';
  consultationDate = '2026-12-14';

  providerMode: AiProviderMode = 'mock';
  apiKey = '';

  isProcessing = false;
  errorMessage = '';

  extractionResult: ConsultationExtraction | null = null;
  validationResult: ValidationResult | null = null;

  reviewState: ConsultationReviewState = {
    approved: false,
    approvedAt: null,
    doctorNotes: '',
  };

  readonly sampleConversations: SampleConversation[] = [
    {
      title: 'Example 1 (Rahul - Headache + Paracetamol + Next week)',
      text: 'Patient: My name is Rahul. I am 35 years old. I have a headache for three days.\nDoctor: Start Paracetamol 500 mg twice daily. Visit me next week.',
    },
    {
      title: 'Example 2 (Stomach pain + Continue medication + After 5 days)',
      text: 'Patient: I have stomach pain since yesterday.\nDoctor: Continue your existing medication. Come back after five days.',
    },
    {
      title: 'Example 3 (Fever only - Mostly missing fields)',
      text: 'Patient: I am having fever.',
    },
  ];

  loadSample(sample: SampleConversation): void {
    this.inputMode = 'text';
    this.conversationText = sample.text;
    this.errorMessage = '';
  }

  async analyzeConversation(textToAnalyze: string = this.conversationText): Promise<void> {
    this.errorMessage = '';
    const trimmed = textToAnalyze.trim();

    if (!trimmed) {
      this.errorMessage = 'Please enter or record a conversation before extracting.';
      return;
    }

    this.isProcessing = true;
    this.reviewState = {
      approved: false,
      approvedAt: null,
      doctorNotes: '',
    };

    try {
      const config: AiProviderConfig = {
        mode: this.providerMode,
        apiKey: this.apiKey,
      };

      this.extractionResult = await this.aiExtractionService.extractFromConversation(
        trimmed,
        this.consultationDate,
        config
      );
      this.validationResult = this.jsonValidationService.validate(this.extractionResult);
    } catch (error) {
      this.errorMessage =
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred during extraction.';
    } finally {
      this.isProcessing = false;
    }
  }

  onExtractionEdited(updated: ConsultationExtraction): void {
    // Recalculate summary and validation whenever the doctor edits or confirms a field.
    updated.extraction_summary = this.aiExtractionService.buildExtractionSummary(updated);
    this.extractionResult = updated;
    this.validationResult = this.jsonValidationService.validate(updated);
    // Any edit invalidates prior approval until the doctor approves again.
    this.reviewState = {
      ...this.reviewState,
      approved: false,
      approvedAt: null,
    };
  }

  onApproveConsultation(): void {
    this.reviewState = {
      ...this.reviewState,
      approved: true,
      approvedAt: new Date().toLocaleString(),
    };
  }
}
