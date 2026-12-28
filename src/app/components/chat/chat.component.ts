import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { environment } from '../../../environments/environment';
import { ChatMessage } from '../../models/chat.models';
import { AgentService } from '../../services/agent.service';

interface ViewItem {
  id: string;
  kind: 'user' | 'assistant' | 'tool' | 'notice';
  text: string;
  level?: 'info' | 'warning' | 'error';
  failed?: boolean;
}

@Component({
  selector: 'app-chat',
  templateUrl: './chat.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatComponent {
  protected readonly agent = inject(AgentService);
  protected readonly draft = signal('');
  protected readonly maxLength = environment.guardrails.maxUserMessageLength;
  protected readonly configured = this.agent.isConfigured();
  protected readonly suggestions = [
    "What's the temperature in Nagpur right now?",
    'Compare humidity in Mumbai and Chennai',
    'Book a dentist appointment for Riya tomorrow at 4 PM',
    "What's on my schedule tomorrow?",
  ];

  protected readonly items = computed<ViewItem[]>(() => this.agent.messages().flatMap(toViewItem));

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  constructor() {
    effect(() => {
      this.items();
      this.agent.activeToolStatus();
      const el = this.scroller()?.nativeElement;
      if (el) setTimeout(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
    });
  }

  protected send(text = this.draft()): void {
    if (!text.trim() || this.agent.isLoading()) return;
    this.draft.set('');
    void this.agent.sendMessage(text);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.send();
    }
  }

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
  }
}

function toViewItem(m: ChatMessage): ViewItem[] {
  switch (m.role) {
    case 'user':
      return [{ id: m.id, kind: 'user', text: m.content }];
    case 'assistant':
      return m.content ? [{ id: m.id, kind: 'assistant', text: m.content }] : [];
    case 'tool':
      return [{ id: m.id, kind: 'tool', text: m.name, failed: /"error"\s*:/.test(m.content) }];
    case 'notice':
      return [{ id: m.id, kind: 'notice', text: m.content, level: m.level }];
  }
}
