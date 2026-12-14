import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SpeechRecognitionService } from '../../services/speech-recognition.service';

/**
 * Provides browser Web Speech API controls (Start / Stop / Clear)
 * and lets the doctor edit the transcribed conversation before submitting
 * it to the AI extraction pipeline.
 */
@Component({
  selector: 'app-voice-input',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './voice-input.component.html',
  styleUrl: './voice-input.component.css'
})
export class VoiceInputComponent {
  @Input() isAnalyzing = false;
  @Output() submitConversation = new EventEmitter<string>();

  selectedLanguage = 'en-US';

  constructor(public readonly speechService: SpeechRecognitionService) {}

  start(): void {
    this.speechService.startRecording(this.selectedLanguage);
  }

  stop(): void {
    this.speechService.stopRecording();
  }

  clear(): void {
    this.speechService.clearTranscript();
  }

  onTranscriptEdit(updatedText: string): void {
    this.speechService.setTranscript(updatedText);
  }

  analyzeTranscript(): void {
    if (this.speechService.isRecording()) {
      this.speechService.stopRecording();
    }
    const text = this.speechService.finalTranscript().trim();
    if (text) {
      this.submitConversation.emit(text);
    }
  }
}
