import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnDestroy, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SpeechRecognitionService } from '../../services/speech-recognition.service';

/**
 * Allows the doctor to record a consultation using the browser Web Speech API,
 * edit the resulting transcript, and submit it to the shared AI extraction flow.
 */
@Component({
  selector: 'app-voice-input',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './voice-input.component.html',
  styleUrl: './voice-input.component.css',
})
export class VoiceInputComponent implements OnDestroy {
  private readonly speechService = inject(SpeechRecognitionService);

  @Input() isProcessing = false;
  @Output() extractTranscript = new EventEmitter<string>();

  transcriptText = '';
  interimTranscript = '';
  isRecording = false;
  speechError = '';
  readonly isSpeechSupported = this.speechService.isSupported();

  startRecording(): void {
    this.speechError = '';
    this.interimTranscript = '';
    this.isRecording = true;

    this.speechService.startRecording(this.transcriptText, {
      onTranscriptUpdate: (finalText, interimText) => {
        this.transcriptText = finalText;
        this.interimTranscript = interimText;
      },
      onError: (message) => {
        this.speechError = message;
        this.isRecording = false;
        this.interimTranscript = '';
      },
      onEnd: () => {
        this.isRecording = false;
        this.interimTranscript = '';
      },
    });
  }

  stopRecording(): void {
    this.speechService.stopRecording();
    this.isRecording = false;
    this.interimTranscript = '';
  }

  clearTranscript(): void {
    this.stopRecording();
    this.transcriptText = '';
    this.interimTranscript = '';
    this.speechError = '';
  }

  submitTranscript(): void {
    this.stopRecording();
    const cleaned = this.transcriptText.trim();
    if (!cleaned) {
      this.speechError = 'Please record or enter a transcript before extracting.';
      return;
    }
    this.speechError = '';
    this.extractTranscript.emit(cleaned);
  }

  ngOnDestroy(): void {
    this.speechService.stopRecording();
  }
}
