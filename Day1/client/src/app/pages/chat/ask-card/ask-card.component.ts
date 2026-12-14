import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ChatService } from '../../../common/service/chat.service';
import { IconComponent } from '../../../common/icon/icon.component';
import { ExternalLinksDirective } from '../../../common/directives/external-links.directive';
import { AskStep } from '../../../common/models/chat-message.interface';
import { markdownToHtml } from '../../../common/utils/markdown.util';

/** A question from the agent. Live: you can answer it; afterwards: shows what you answered. */
@Component({
  selector: 'app-ask-card',
  standalone: true,
  imports: [FormsModule, IconComponent, ExternalLinksDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './ask-card.component.html',
})
export class AskCardComponent implements AfterViewInit {
  private readonly chat = inject(ChatService);
  readonly step = input.required<AskStep>();
  readonly question = computed(() => markdownToHtml(this.step().question));
  readonly answered = computed(() => this.step().answer !== undefined);

  readonly value = signal('');
  readonly sending = signal(false);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  ngAfterViewInit(): void {
    setTimeout(() => this.field()?.nativeElement.focus(), 50);
  }

  async submit(): Promise<void> {
    const answer = this.value().trim();
    if (!answer) return this.field()?.nativeElement.focus();
    this.sending.set(true);
    const ok = await this.chat.answer(this.step(), answer);
    if (!ok) this.sending.set(false);
  }
}
