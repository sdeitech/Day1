import { Component, signal } from '@angular/core';
import { EssForecastComponent } from './ess-forecast.component';
import { HssRiskComponent } from './hss-risk.component';

type View = 'hss' | 'ess';

@Component({
  selector: 'app-trends',
  standalone: true,
  imports: [HssRiskComponent, EssForecastComponent],
  template: `
    <div class="wrap">
      <header>
        <h1>Trends and prediction</h1>
        <nav>
          <button [class.on]="view() === 'hss'" (click)="view.set('hss')">🩺 HSS · risk level of the patient</button>
          <button [class.on]="view() === 'ess'" (click)="view.set('ess')">🌹 ESS · life of the flower</button>
        </nav>
      </header>

      <div class="body">
        @switch (view()) {
          @case ('hss') { <app-hss-risk /> }
          @case ('ess') { <app-ess-forecast /> }
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; background: #f1f3f9; }
    .wrap { max-width: 1100px; margin: 0 auto; padding: 16px 18px 40px; }
    header { margin-bottom: 12px; } h1 { margin: 0 0 8px; font-size: 20px; }
    nav { display: flex; gap: 6px; flex-wrap: wrap; } nav button { border: 1px solid #d5d9e4; background: #fff; border-radius: 10px; padding: 9px 16px; font: inherit; font-weight: 600; cursor: pointer; color: #4b5563; }
    nav button.on { background: #4f46e5; color: #fff; border-color: #4f46e5; }
    .card { background: #fff; border: 1px solid #e8eaf0; border-radius: 14px; padding: 14px 18px; margin-bottom: 14px; }
    h3 { margin: 0 0 8px; font-size: 15px; } h4 { margin: 12px 0 6px; font-size: 13px; } p { font-size: 13.5px; line-height: 1.5; margin: 6px 0; } .muted { color: #6b7280; font-size: 12.5px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; } th { text-align: left; font-size: 11.5px; color: #6b7280; padding: 6px 8px; border-bottom: 1px solid #e8eaf0; } td { padding: 7px 8px; border-bottom: 1px solid #f0f1f6; vertical-align: top; }
    .seven { padding-left: 20px; font-size: 13.5px; line-height: 1.6; margin: 6px 0; } .seven li { margin: 3px 0; }
  `],
})
export class TrendsComponent {
  view = signal<View>('hss');

}
