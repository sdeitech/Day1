import { Directive, HostListener } from '@angular/core';

/** Opens links inside rendered agent replies in a new tab, without giving that page access to this one. */
@Directive({ selector: '[appExternalLinks]', standalone: true })
export class ExternalLinksDirective {
  @HostListener('click', ['$event'])
  onClick(e: MouseEvent): void {
    const a = (e.target as HTMLElement | null)?.closest('a');
    if (!a?.href || !/^https?:/i.test(a.href)) return;
    e.preventDefault();
    window.open(a.href, '_blank', 'noopener,noreferrer');
  }
}
