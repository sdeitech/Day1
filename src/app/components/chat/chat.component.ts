import {
  Component,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { AgentService } from '../../services/agent.service';

@Component({
  selector: 'app-chat',
  standalone: true,
  templateUrl: './chat.component.html',
  styleUrl: './chat.component.css',
})
export class ChatComponent {
  readonly agent = inject(AgentService);
  readonly draft = signal('');

  private readonly messagesContainer =
    viewChild<ElementRef<HTMLDivElement>>('messagesContainer');

  readonly quickPrompts = [
    "What's the current weather in Nagpur?",
    'Compare temperature in Mumbai and Shimla',
    'Book a Dental Checkup for Aarav tomorrow at 10:30 AM',
    'Show all my scheduled appointments',
  ];

  constructor() {
    effect(() => {
      // Track reactive dependencies so the chat auto-scrolls on new messages/status
      this.agent.messages();
      this.agent.activeToolStatus();
      queueMicrotask(() => this.scrollToBottom());
    });
  }

  onInput(event: Event): void {
    const target = event.target as HTMLTextAreaElement;
    this.draft.set(target.value);
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.submit();
    }
  }

  usePrompt(prompt: string): void {
    if (this.agent.isLoading()) {
      return;
    }
    this.draft.set(prompt);
    void this.submit();
  }

  async submit(): Promise<void> {
    const text = this.draft().trim();
    if (!text || this.agent.isLoading()) {
      return;
    }
    this.draft.set('');
    await this.agent.sendMessage(text);
  }

  formatTime(iso: string): string {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(new Date(iso));
    } catch {
      return '';
    }
  }

  private scrollToBottom(): void {
    const el = this.messagesContainer()?.nativeElement;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }
}
