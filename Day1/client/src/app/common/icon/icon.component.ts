import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ICONS, IconName } from '../utils/icons';

/** <app-icon name="search" />: inline SVG from the constant ICONS map (no user input reaches it). */
@Component({
  selector: 'app-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
  host: { '[innerHTML]': 'svg()', 'aria-hidden': 'true', class: 'icon-host' },
})
export class IconComponent {
  private readonly sanitizer = inject(DomSanitizer);
  readonly name = input.required<IconName>();
  readonly size = input<'sm' | 'md'>('md');

  readonly svg = computed<SafeHtml>(() =>
    this.sanitizer.bypassSecurityTrustHtml(
      `<svg class="ico ${this.size() === 'sm' ? 'ico-sm' : ''}" viewBox="0 0 24 24">${ICONS[this.name()] ?? ICONS.sparkle}</svg>`,
    ),
  );
}
