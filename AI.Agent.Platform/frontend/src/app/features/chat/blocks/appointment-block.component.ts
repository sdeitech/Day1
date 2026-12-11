import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AppointmentBlockData, UiBlock } from '../../../core/models';
import { StatusBadgeComponent } from '../../../shared/components/badge.component';
import { dataOf } from './block-action';

@Component({
  selector: 'app-appointment-block',
  imports: [DatePipe, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">
      <span>{{ block().title || 'Appointment' }}</span>
      <app-status-badge [status]="d().status" />
    </div>
    <div class="appt">
      <div class="date" aria-hidden="true">
        <span class="m">{{ d().start | date: 'MMM' }}</span>
        <span class="dd">{{ d().start | date: 'd' }}</span>
      </div>
      <div class="grow">
        <div class="when">{{ d().start | date: 'EEEE, d MMMM y · h:mm a' }}</div>
        <div>{{ d().providerName }} · <span class="muted">{{ d().clinicName }}</span></div>
        @if (d().appointmentType) { <div class="muted small">{{ d().appointmentType }}</div> }
        @if (d().reason) { <div class="small">Reason: {{ d().reason }}</div> }
        @if (d().appointmentId) { <div class="muted small mono">Ref {{ d().appointmentId }}</div> }
      </div>
    </div>
  `,
  styles: `
    .appt { display: flex; gap: 14px; align-items: flex-start; }
    .date {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      width: 54px; height: 58px; border-radius: var(--radius); flex-shrink: 0;
      background: var(--color-primary-soft); color: var(--color-primary);
    }
    .m { font-size: 0.7rem; font-weight: 700; text-transform: uppercase; }
    .dd { font-size: 1.4rem; font-weight: 700; line-height: 1; }
    .when { font-weight: 600; }
  `,
})
export class AppointmentBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly d = computed(() => dataOf<AppointmentBlockData>(this.block().data));
}
