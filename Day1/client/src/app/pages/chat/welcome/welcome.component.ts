import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { IconComponent } from '../../../common/icon/icon.component';
import { IconName } from '../../../common/utils/icons';

/** First screen of a new conversation: what the agent can do, with ready-made examples. */
@Component({
  selector: 'app-welcome',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './welcome.component.html',
  styleUrl: './welcome.component.scss',
})
export class WelcomeComponent {
  readonly pick = output<string>();

  readonly suggestions: { icon: IconName; title: string; text: string }[] = [
    { icon: 'bed', title: 'Conditional booking', text: 'Book me a hotel if the temperature drops below 25°C' },
    { icon: 'umbrella', title: 'Weather reminder', text: "If it's going to rain tomorrow in Mumbai, remind me to carry an umbrella" },
    { icon: 'search', title: 'Research', text: 'Find 2 well-rated hotels on Mall Road, Shimla with prices' },
    { icon: 'user', title: 'Teach it about you', text: 'My home city is Pune and I usually travel with my wife' },
  ];

  readonly steps = [
    { title: 'Understands', text: 'Figures out what your request depends on: where, when, who, budget.' },
    { title: 'Fills the gaps', text: "Checks memory, weather and the web, and asks you only what's still missing." },
    { title: 'Acts with your OK', text: 'Runs now, or watches for a condition and acts when it comes true.' },
  ];
}
