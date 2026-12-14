import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { IconComponent } from '../icon/icon.component';
import { IntakeService } from '../service/intake.service';
import { LayoutService } from '../service/layout.service';
import { ThemeService } from '../service/theme.service';
import { AppDataService } from '../service/app-data.service';
import { Mode } from '../models/config.interface';
import { IconName } from '../utils/icons';
import { selectConfig } from '../../state-store/intake.selectors';

const PROVIDER_NAMES = { gemini: 'Gemini', openai: 'OpenAI', anthropic: 'Claude' } as const;

/** Top bar: which form to fill (or auto-detect), the AI in use, and the theme switch. */
@Component({
  selector: 'app-header',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeaderComponent {
  readonly intake = inject(IntakeService);
  readonly layout = inject(LayoutService);
  readonly theme = inject(ThemeService);
  readonly data = inject(AppDataService);
  readonly config = inject(Store).selectSignal(selectConfig);

  readonly modes = computed<{ id: Mode; label: string; icon: IconName }[]>(() => [
    { id: 'auto', label: 'Auto-detect', icon: 'wand' },
    ...(this.config()?.useCases ?? []).map((u) => ({ id: u.id as Mode, label: u.id === 'medical' ? 'Medical' : 'Logistics', icon: u.icon })),
  ]);

  /** While a record is open, its form is the one shown as selected. */
  readonly selected = computed<Mode>(() => this.intake.useCase() ?? this.intake.mode());
  readonly provider = computed(() => {
    const c = this.config();
    return c ? `${PROVIDER_NAMES[c.provider]} · ${c.model}` : '';
  });

  pick(mode: Mode): void {
    const open = this.intake.useCase();
    if (open && mode !== open) {
      if (mode === 'auto') {
        this.intake.mode.set('auto');
        return;
      }
      if (!this.intake.newIntake()) return; // they chose to keep the current record
    }
    this.intake.mode.set(mode);
  }
}
