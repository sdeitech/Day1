import { Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BookingService } from './booking.service';
import { ChatMessage, ConfirmationCard, ServiceMode } from './models';

interface TextSegment {
  text: string;
  bold: boolean;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  private readonly bookingService = inject(BookingService);

  @ViewChild('messagesContainer') messagesContainer?: ElementRef<HTMLDivElement>;

  readonly sessionId = this.getOrCreateSessionId();

  activeService: ServiceMode | null = null;
  draftMessage = '';
  isLoading = false;
  groqConfigured = true;
  backendReachable = true;
  showConfirmationsDrawer = false;

  readonly quickPrompts: Record<ServiceMode, string[]> = {
    clinic: [
      'I need a pediatrician tomorrow',
      'Which doctors are available today?',
      'Book a dermatologist appointment this week',
    ],
    flowers: [
      'I want to send red roses tomorrow',
      'What birthday bouquets are in stock?',
      'Order 2 sunflower bunches for delivery',
    ],
  };

  conversations: Record<ServiceMode, ChatMessage[]> = {
    clinic: [this.createWelcomeMessage('clinic')],
    flowers: [this.createWelcomeMessage('flowers')],
  };

  confirmations: ConfirmationCard[] = [];

  ngOnInit(): void {
    this.bookingService.checkHealth().subscribe({
      next: (res) => {
        this.backendReachable = true;
        this.groqConfigured = res.groq_configured;
      },
      error: () => {
        this.backendReachable = false;
      },
    });
  }

  selectService(service: ServiceMode): void {
    this.activeService = service;
    this.scrollToBottom();
  }

  backToSelection(): void {
    this.activeService = null;
  }

  get currentMessages(): ChatMessage[] {
    if (!this.activeService) {
      return [];
    }
    return this.conversations[this.activeService];
  }

  usePrompt(prompt: string): void {
    if (!this.activeService || this.isLoading) {
      return;
    }
    this.draftMessage = prompt;
    this.sendMessage();
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.sendMessage();
    }
  }

  sendMessage(): void {
    if (!this.activeService || this.isLoading) {
      return;
    }
    const text = this.draftMessage.trim();
    if (!text) {
      return;
    }

    const service = this.activeService;
    this.draftMessage = '';

    this.conversations[service].push({
      id: this.uid(),
      sender: 'user',
      text,
      timestamp: this.formatTime(new Date()),
    });
    this.isLoading = true;
    this.scrollToBottom();

    this.bookingService.sendMessage(this.sessionId, service, text).subscribe({
      next: (res) => {
        this.isLoading = false;
        this.conversations[service].push({
          id: this.uid(),
          sender: 'assistant',
          text: res.reply,
          timestamp: this.formatTime(new Date()),
          confirmationCard: res.confirmation_card,
          blocked: res.blocked,
        });
        if (res.confirmation_card) {
          this.confirmations = [res.confirmation_card, ...this.confirmations];
        }
        this.scrollToBottom();
      },
      error: () => {
        this.isLoading = false;
        this.conversations[service].push({
          id: this.uid(),
          sender: 'assistant',
          text: "I'm having trouble reaching our booking desk right now. Please check that the service is running and try again.",
          timestamp: this.formatTime(new Date()),
        });
        this.scrollToBottom();
      },
    });
  }

  resetCurrentChat(): void {
    if (!this.activeService || this.isLoading) {
      return;
    }
    const service = this.activeService;
    this.bookingService.resetConversation(this.sessionId, service).subscribe({
      next: () => {
        this.conversations[service] = [this.createWelcomeMessage(service)];
      },
      error: () => {
        this.conversations[service] = [this.createWelcomeMessage(service)];
      },
    });
  }

  parseFormattedSegments(text: string): TextSegment[] {
    const segments: TextSegment[] = [];
    const regex = /\*\*(.+?)\*\*/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        segments.push({ text: text.slice(lastIndex, match.index), bold: false });
      }
      segments.push({ text: match[1], bold: true });
      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) {
      segments.push({ text: text.slice(lastIndex), bold: false });
    }
    return segments.length ? segments : [{ text, bold: false }];
  }

  private createWelcomeMessage(service: ServiceMode): ChatMessage {
    const text =
      service === 'clinic'
        ? "Welcome to **City Health Clinic**! Tell me what kind of doctor you're looking for and when you'd like to come in, and I'll check our open slots for you."
        : "Welcome to **Bloom Flower Shop**! Let me know what flowers or occasion you're shopping for, and I'll check our fresh stock and arrange delivery.";

    return {
      id: this.uid(),
      sender: 'assistant',
      text,
      timestamp: this.formatTime(new Date()),
    };
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      const el = this.messagesContainer?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }, 30);
  }

  private getOrCreateSessionId(): string {
    try {
      const existing = sessionStorage.getItem('booking_agent_session_id');
      if (existing) {
        return existing;
      }
      const created = 'cust-' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem('booking_agent_session_id', created);
      return created;
    } catch {
      return 'cust-' + Math.random().toString(36).slice(2, 10);
    }
  }

  private uid(): string {
    return Math.random().toString(36).slice(2, 11);
  }

  private formatTime(d: Date): string {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}
