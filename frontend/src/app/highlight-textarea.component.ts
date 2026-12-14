import { Component, ElementRef, ViewChild, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Span } from './structured-output.component';

/** A textarea whose text can be highlighted (extracted = green, inferred = amber) via a mirrored backdrop. */
@Component({
  selector: 'app-highlight-textarea',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="box">
      <div class="backdrop" #backdrop aria-hidden="true"><div class="hl">@for (s of segments(); track $index) {@if (s.status) {<mark [class]="s.status">{{ s.text }}</mark>} @else {{{ s.text }}}}&#8203;</div></div>
      <textarea #ta [ngModel]="value()" (ngModelChange)="value.set($event)" (scroll)="sync()" [placeholder]="placeholder()" spellcheck="false"></textarea>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .box { position: relative; height: 100%; min-height: 300px; }
    .backdrop, textarea {
      position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; box-sizing: border-box;
      padding: 12px 14px; border: 1px solid #d5d9e4; border-radius: 12px;
      font: 13.5px/1.55 ui-monospace, Consolas, monospace; letter-spacing: normal;
      white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; overflow-y: scroll; overflow-x: hidden;
    }
    .backdrop { border-color: transparent; color: transparent; pointer-events: none; scrollbar-color: transparent transparent; background: #fff; }
    textarea { background: transparent; resize: none; outline: none; z-index: 1; color: #1f2937; }
    textarea:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
    mark { color: transparent; padding: 0; margin: 0; border-radius: 3px; }
    mark.extracted { background: #bbf7d0; }
    mark.inferred { background: #fde68a; }
  `],
})
export class HighlightTextareaComponent {
  value = model<string>('');
  spans = input<Span[]>([]);
  placeholder = input<string>('');

  @ViewChild('ta') private ta?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('backdrop') private backdrop?: ElementRef<HTMLElement>;

  segments = computed(() => {
    const text = this.value();
    const out: { text: string; status: '' | 'extracted' | 'inferred' }[] = [];
    let pos = 0;
    for (const s of this.spans()) {
      if (s.start < pos || s.end > text.length) continue; // stale or overlapping span
      if (s.start > pos) out.push({ text: text.slice(pos, s.start), status: '' });
      out.push({ text: text.slice(s.start, s.end), status: s.status });
      pos = s.end;
    }
    if (pos < text.length) out.push({ text: text.slice(pos), status: '' });
    return out;
  });

  sync(): void {
    if (this.ta && this.backdrop) this.backdrop.nativeElement.scrollTop = this.ta.nativeElement.scrollTop;
  }
}
