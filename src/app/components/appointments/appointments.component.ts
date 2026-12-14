import { Component, inject, output } from '@angular/core';
import { AppointmentStorageService } from '../../services/appointment-storage.service';

@Component({
  selector: 'app-appointments',
  standalone: true,
  templateUrl: './appointments.component.html',
  styleUrl: './appointments.component.css',
})
export class AppointmentsComponent {
  readonly storage = inject(AppointmentStorageService);
  readonly closeDrawer = output<void>();

  deleteAppointment(id: string): void {
    this.storage.deleteAppointment(id);
  }

  clearAll(): void {
    this.storage.clearAppointments();
  }
}
