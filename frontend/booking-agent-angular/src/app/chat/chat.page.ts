import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnInit,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { UiOptionItem } from '../core/models/api.models';
import { LoadingComponent } from '../shared/ui/loading.component';
import { ConfirmService } from '../shared/confirm/confirm.service';
import { MessageBubbleComponent } from './components/message-bubble.component';
import { ChatService } from './chat.service';

const SUGGESTIONS = [
  'Book a doctor appointment',
  'Reserve a table for 2 tonight',
  'Order food for delivery',
  'Where is my order?',
];

@Component({
  selector: 'app-chat-page',
  imports: [MessageBubbleComponent, LoadingComponent, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './chat.page.html',
  styleUrl: './chat.page.scss',
})
export class ChatPage implements OnInit {
  protected readonly chat = inject(ChatService);
  private readonly confirmDialog = inject(ConfirmService);
  protected readonly suggestions = SUGGESTIONS;
  protected readonly showSessions = signal(false);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly input = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  constructor() {
    effect(() => {
      this.chat.messages();
      this.chat.typing();
      queueMicrotask(() => {
        const el = this.scroller()?.nativeElement;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  }

  ngOnInit(): void {
    void this.chat.init();
  }

  protected isLastIndex(i: number): boolean {
    return i === this.chat.messages().length - 1;
  }

  protected onInput(ev: Event): void {
    this.chat.setDraft((ev.target as HTMLTextAreaElement).value);
  }

  protected onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      this.submit();
    }
  }

  protected submit(): void {
    void this.chat.sendText(this.chat.draft());
  }

  protected select(item: UiOptionItem): void {
    void this.chat.selectOption(item);
  }

  protected add(item: UiOptionItem): void {
    this.chat.appendToDraft(`1 x ${item.title}`);
    this.input()?.nativeElement.focus();
  }

  protected respond(e: { actionId: string; approved: boolean }): void {
    void this.chat.respondToConfirmation(e.actionId, e.approved);
  }

  protected async open(id: string): Promise<void> {
    this.showSessions.set(false);
    await this.chat.openSession(id);
  }

  protected async remove(id: string, title: string | null): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Delete conversation?',
      message: `"${title || 'Untitled chat'}" will be permanently deleted.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (ok) await this.chat.deleteSession(id);
  }
}
