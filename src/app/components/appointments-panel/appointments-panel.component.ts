import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AppointmentStorageService } from '../../services/appointment-storage.service';
import { formatDisplayDate, formatTime12h } from '../../utils/ist-time';

@Component({
  selector: 'app-appointments-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="panel">
      <header class="panel__header">
        <h2>Appointments <span class="count">{{ storage.appointments().length }}</span></h2>
        @if (storage.appointments().length) {
          <button type="button" class="btn btn--ghost btn--danger" (click)="clearAll()">Clear all</button>
        }
      </header>

      <ul class="appt-list">
        @for (a of storage.appointments(); track a.id) {
          <li class="appt">
            <div class="appt__when">
              <span>{{ displayDate(a.date) }}</span>
              <strong>{{ displayTime(a.timeSlot) }}</strong>
            </div>
            <div class="appt__body">
              <div class="appt__title">{{ a.title }}</div>
              <div class="appt__meta">👤 {{ a.attendeeName }}</div>
              @if (a.notes) {
                <div class="appt__notes">{{ a.notes }}</div>
              }
            </div>
            <button type="button" class="icon-btn" (click)="storage.remove(a.id)" [attr.aria-label]="'Delete ' + a.title">✕</button>
          </li>
        } @empty {
          <li class="appt-empty">No appointments yet. Ask the assistant to book one!</li>
        }
      </ul>
      <p class="panel__footer">Stored in this browser's localStorage.</p>
    </aside>
  `,
})
export class AppointmentsPanelComponent {
  protected readonly storage = inject(AppointmentStorageService);
  protected readonly displayDate = formatDisplayDate;
  protected readonly displayTime = formatTime12h;

  protected clearAll(): void {
    if (confirm('Delete all saved appointments?')) this.storage.clear();
  }
}
