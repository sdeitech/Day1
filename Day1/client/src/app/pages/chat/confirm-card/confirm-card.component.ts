import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { ChatService } from '../../../common/service/chat.service';
import { IconComponent } from '../../../common/icon/icon.component';
import { ConfirmStep } from '../../../common/models/chat-message.interface';

/** An action the agent wants to take on your behalf. Nothing happens until you approve. */
@Component({
  selector: 'app-confirm-card',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './confirm-card.component.html',
})
export class ConfirmCardComponent implements AfterViewInit {
  private readonly chat = inject(ChatService);
  readonly step = input.required<ConfirmStep>();
  readonly decided = computed(() => this.step().approved !== undefined);
  readonly sending = signal(false);
  private readonly approveBtn = viewChild<ElementRef<HTMLButtonElement>>('approve');

  ngAfterViewInit(): void {
    setTimeout(() => this.approveBtn()?.nativeElement.focus(), 50);
  }

  async decide(approved: boolean): Promise<void> {
    this.sending.set(true);
    const ok = await this.chat.decide(this.step(), approved);
    if (!ok) this.sending.set(false);
  }
}
