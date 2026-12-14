import { Component, inject, signal } from '@angular/core';
import { AppointmentsComponent } from './components/appointments/appointments.component';
import { ChatComponent } from './components/chat/chat.component';
import { AppointmentStorageService } from './services/appointment-storage.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ChatComponent, AppointmentsComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly title = 'Indian Weather and Patient Appointment Booking';
  readonly storage = inject(AppointmentStorageService);
  readonly isDrawerOpen = signal(false);

  toggleDrawer(): void {
    this.isDrawerOpen.update((open) => !open);
  }

  closeDrawer(): void {
    this.isDrawerOpen.set(false);
  }
}
