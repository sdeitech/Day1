import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ChatService } from '../../../common/service/chat.service';
import { IconComponent } from '../../../common/icon/icon.component';
import { AutosizeDirective } from '../../../common/directives/autosize.directive';

/** The message box. Enter sends, Shift+Enter adds a line, "/" anywhere focuses it. */
@Component({
  selector: 'app-composer',
  standalone: true,
  imports: [FormsModule, IconComponent, AutosizeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './composer.component.html',
  styleUrl: './composer.component.scss',
})
export class ComposerComponent {
  readonly chat = inject(ChatService);
  readonly text = signal('');
  private readonly box = viewChild.required<ElementRef<HTMLTextAreaElement>>('box');
  private readonly autosize = viewChild.required(AutosizeDirective);

  focus(): void {
    this.box().nativeElement.focus();
  }

  submit(): void {
    if (this.chat.busy() || !this.text().trim()) return;
    this.chat.send(this.text());
    this.text.set('');
    setTimeout(() => this.autosize().resize());
  }

  onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      this.submit();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onGlobalKey(e: KeyboardEvent): void {
    const active = document.activeElement;
    const typing = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
    if (e.key === '/' && !typing) {
      e.preventDefault();
      this.focus();
    }
  }
}
