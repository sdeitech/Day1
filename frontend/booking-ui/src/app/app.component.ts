import { Component, OnInit } from '@angular/core';
import {
  BookingService,
  ClinicAppointment,
  FlowerItem,
  FlowerOrder,
} from './booking.service';

interface ChatMessage {
  sender: 'user' | 'agent';
  text: string;
  toolCalls?: string[];
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css'],
})
export class AppComponent implements OnInit {
  context: 'clinic' | 'flower' | 'both' = 'clinic';
  sessionId = 'session-' + Math.random().toString(36).slice(2, 9);
  userInput = '';
  loading = false;
  demoMode = false;

  messages: ChatMessage[] = [
    {
      sender: 'agent',
      text: 'Hello! Select a context above (Clinic, Flower Shop, or Both) and tell me what you would like to book.',
    },
  ];

  appointments: ClinicAppointment[] = [];
  flowers: FlowerItem[] = [];
  orders: FlowerOrder[] = [];

  constructor(private booking: BookingService) {}

  ngOnInit(): void {
    this.refreshDashboard();
  }

  onContextChange(): void {
    this.messages.push({
      sender: 'agent',
      text: `Switched context to: ${this.contextLabel}. How can I help?`,
    });
  }

  get contextLabel(): string {
    if (this.context === 'clinic') return 'Clinic Appointment';
    if (this.context === 'flower') return 'Flower Shop';
    return 'Both (Clinic & Flower Shop)';
  }

  sendMessage(): void {
    const text = this.userInput.trim();
    if (!text || this.loading) return;

    this.messages.push({ sender: 'user', text });
    this.userInput = '';
    this.loading = true;

    this.booking.sendChat(this.sessionId, this.context, text).subscribe({
      next: (res) => {
        this.demoMode = res.usedFallback;
        this.messages.push({
          sender: 'agent',
          text: res.reply,
          toolCalls: res.toolCalls,
        });
        this.loading = false;
        this.refreshDashboard();
      },
      error: (err) => {
        this.messages.push({
          sender: 'agent',
          text: `Error connecting to API (http://localhost:5282): ${err.message}`,
        });
        this.loading = false;
      },
    });
  }

  refreshDashboard(): void {
    this.booking.getClinicAppointments().subscribe({
      next: (data) => (this.appointments = data),
      error: () => {},
    });
    this.booking.getFlowers().subscribe({
      next: (data) => (this.flowers = data),
      error: () => {},
    });
    this.booking.getFlowerOrders().subscribe({
      next: (data) => (this.orders = data),
      error: () => {},
    });
  }

  cancelAppointment(id: number): void {
    this.booking.cancelClinicAppointment(id).subscribe(() => this.refreshDashboard());
  }

  cancelOrder(id: number): void {
    this.booking.cancelFlowerOrder(id).subscribe(() => this.refreshDashboard());
  }
}
