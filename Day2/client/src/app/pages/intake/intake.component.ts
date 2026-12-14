import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { ConversationComponent } from './conversation/conversation.component';
import { ComposerComponent } from './composer/composer.component';
import { RecordPanelComponent } from './record-panel/record-panel.component';
import { FormPickerComponent } from './form-picker/form-picker.component';
import { IconComponent } from '../../common/icon/icon.component';
import { IntakeService } from '../../common/service/intake.service';

/** The intake screen: conversation with the agent on the left, the record it builds on the right. */
@Component({
  selector: 'app-intake',
  standalone: true,
  imports: [ConversationComponent, ComposerComponent, RecordPanelComponent, FormPickerComponent, IconComponent],
  templateUrl: './intake.component.html',
  styleUrl: './intake.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IntakeComponent {
  readonly intake = inject(IntakeService);
  /** On phones only one column fits: which one is showing. */
  readonly tab = signal<'talk' | 'record'>('talk');

  constructor() {
    // On phones, jump to the record when the agent produces one.
    let last = this.intake.turns().length;
    effect(() => {
      const turns = this.intake.turns();
      const newest = turns[turns.length - 1];
      if (turns.length > last && newest?.role === 'agent' && !newest.error && matchMedia('(max-width: 920px)').matches) {
        this.tab.set('record');
      }
      last = turns.length;
    }, { allowSignalWrites: true });
  }
}
