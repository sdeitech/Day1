import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { IconComponent } from '../../icon/icon.component';
import { IconName } from '../../utils/icons';
import { timeAgo } from '../../utils/time.util';
import { selectActivity } from '../../../state-store/agent.selectors';

const KIND_ICONS: Record<string, IconName> = {
  TOOL: 'sparkle',
  FIRED: 'bell',
  NOTIFY: 'bell',
  OPENED: 'external',
  CANCELLED: 'x',
  REJECTED: 'x',
};

/** Everything the agent did, newest first (from data/activity.log). */
@Component({
  selector: 'app-activity-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './activity-panel.component.html',
})
export class ActivityPanelComponent {
  readonly activity = inject(Store).selectSignal(selectActivity);
  readonly timeAgo = timeAgo;

  icon(text: string): IconName {
    return KIND_ICONS[text.split(' ')[0]] ?? 'activity';
  }

  short(text: string): string {
    return text.length > 220 ? text.slice(0, 220) + '…' : text;
  }
}
