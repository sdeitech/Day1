import { ChangeDetectionStrategy, Component, ElementRef, afterRender, computed, inject, viewChild } from '@angular/core';
import { IconComponent } from '../../../common/icon/icon.component';
import { IntakeService } from '../../../common/service/intake.service';
import { InputSource, Turn } from '../../../common/models/intake.interface';
import { IconName } from '../../../common/utils/icons';
import { clockTime, seconds } from '../../../common/utils/time.util';

/** The back-and-forth with the agent: what you said, what it did, what it still needs. */
@Component({
  selector: 'app-conversation',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './conversation.component.html',
  styleUrl: './conversation.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConversationComponent {
  readonly intake = inject(IntakeService);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  readonly clockTime = clockTime;
  readonly seconds = seconds;

  readonly sourceIcon: Record<InputSource, IconName> = { typed: 'edit', voice: 'mic', audio: 'upload', sample: 'sparkle' };
  readonly sourceLabel: Record<InputSource, string> = { typed: 'Typed', voice: 'Dictated', audio: 'From audio', sample: 'Sample' };

  /** The steps shown while the agent works. */
  readonly liveSteps = computed(() => {
    const phase = this.intake.phase();
    const continuing = this.intake.hasRecord();
    const order = ['detect', 'extract', 'validate'] as const;
    const at = phase ? order.indexOf(phase) : -1;
    return [
      ...(continuing ? [] : [{ id: 'detect', label: 'Working out which form fits' }]),
      { id: 'extract', label: continuing ? 'Reading your answer and updating the record' : 'Extracting the details' },
      { id: 'validate', label: 'Checking for missing or wrong values' },
    ].map((s) => {
      const i = order.indexOf(s.id as (typeof order)[number]);
      return { ...s, state: i < at ? 'done' : i === at ? 'now' : 'todo' };
    });
  });

  private lastCount = -1;

  constructor() {
    // Keep the newest message in view.
    afterRender(() => {
      this.scroller()?.nativeElement.querySelector('mark.src-hl')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const count = this.intake.turns().length + (this.intake.busy() ? 1 : 0);
      if (count !== this.lastCount) {
        this.lastCount = count;
        const el = this.scroller()?.nativeElement;
        el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    });
  }

  /** The highlighted span inside this user turn, if the hovered source points at it. */
  span(t: Turn): { start: number; end: number } | null {
    const h = this.intake.highlight();
    if (!h || !h.verified || h.start < 0) return null;
    return this.intake.inputIndex().get(t.id) === h.input ? { start: h.start, end: h.end } : null;
  }

  /** Splits an agent message into its lead sentence and its bullet questions. */
  parts(t: Turn): { lead: string; bullets: string[] } {
    const lines = t.text.split('\n');
    return { lead: lines.filter((l) => !l.startsWith('• ')).join(' '), bullets: lines.filter((l) => l.startsWith('• ')).map((l) => l.slice(2)) };
  }

  stepIcon(id: string): IconName {
    return id === 'detect' ? 'wand' : id === 'extract' ? 'sparkle' : 'check';
  }
}
