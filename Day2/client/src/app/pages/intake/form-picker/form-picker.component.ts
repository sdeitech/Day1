import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { IconComponent } from '../../../common/icon/icon.component';
import { IntakeService } from '../../../common/service/intake.service';
import { AppDataService } from '../../../common/service/app-data.service';
import { FieldDef, UseCaseDef } from '../../../common/models/config.interface';
import { selectConfig } from '../../../state-store/intake.selectors';

/** Shown before a record exists: the two forms, what they capture, and one-click samples. */
@Component({
  selector: 'app-form-picker',
  standalone: true,
  imports: [IconComponent],
  template: `
    <div class="wrap">
      <div class="kicker"><app-icon name="form" size="sm" />Structured output</div>
      <h2>The agent fills one of these forms</h2>
      <p class="sub">Just describe the case on the left: it picks the form by itself. Or try a sample to see it work.</p>

      @if (data.offline()) {
        <div class="offline">
          <app-icon name="alert" />
          <div>
            <b>Can't reach the backend.</b> Start the app with <code>npm start</code> in the <code>Day2</code> folder, then
            <button class="link" (click)="data.load()">try again</button>.
          </div>
        </div>
      }

      <div class="cards">
        @for (u of config()?.useCases ?? []; track u.id) {
          <article class="uc" [class.logistics]="u.id === 'logistics'" [class.picked]="intake.mode() === u.id">
            <header>
              <span class="ic"><app-icon [name]="u.icon" /></span>
              <div>
                <h3>{{ u.title }}</h3>
                <p>{{ u.subtitle }}</p>
              </div>
            </header>
            <div class="fields">
              @for (f of required(u); track f.key) {
                <span class="f">{{ f.label }}<i>*</i></span>
              }
              @for (f of optional(u); track f.key) {
                <span class="f opt">{{ f.label }}</span>
              }
            </div>
            <div class="label">Try a sample</div>
            <div class="samples">
              @for (s of u.samples; track s.label) {
                <button class="btn btn-sm" [disabled]="intake.busy()" (click)="trySample(u, s.text)" [title]="s.text">
                  <app-icon name="sparkle" size="sm" />{{ s.label }}
                </button>
              }
            </div>
            <button class="btn btn-ghost btn-sm manual" (click)="intake.startBlank(u.id)"><app-icon name="edit" size="sm" />Fill in by hand</button>
          </article>
        }
      </div>
    </div>
  `,
  styleUrl: './form-picker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FormPickerComponent {
  readonly intake = inject(IntakeService);
  readonly data = inject(AppDataService);
  readonly config = inject(Store).selectSignal(selectConfig);

  private flat(u: UseCaseDef): FieldDef[] {
    return u.sections.flatMap((s) => s.fields);
  }
  required(u: UseCaseDef): FieldDef[] {
    return this.flat(u).filter((f) => f.required);
  }
  optional(u: UseCaseDef): FieldDef[] {
    return this.flat(u).filter((f) => !f.required);
  }

  trySample(u: UseCaseDef, text: string): void {
    this.intake.mode.set('auto'); // let the agent show off its detection
    void this.intake.send(text, 'sample');
  }
}
