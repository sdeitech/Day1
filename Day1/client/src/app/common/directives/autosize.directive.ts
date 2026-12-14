import { Directive, ElementRef, HostListener, inject, input } from '@angular/core';

/** Grows a textarea with its content, up to `maxHeight` pixels. */
@Directive({ selector: 'textarea[appAutosize]', standalone: true })
export class AutosizeDirective {
  private readonly el = inject<ElementRef<HTMLTextAreaElement>>(ElementRef);
  readonly maxHeight = input(200);

  @HostListener('input')
  resize(): void {
    const ta = this.el.nativeElement;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, this.maxHeight()) + 'px';
  }
}
