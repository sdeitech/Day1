import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface ChatResponse {
  reply: string;
  usedFallback: boolean;
  toolCalls: string[];
}

export interface ClinicAppointment {
  id: number;
  patientName: string;
  date: string;
  time: string;
  reason: string;
  status: string;
}

export interface FlowerItem {
  name: string;
  price: number;
  stock: number;
}

export interface FlowerOrder {
  id: number;
  customerName: string;
  itemName: string;
  quantity: number;
  deliveryDate: string;
  totalPrice: number;
  status: string;
}

@Injectable({ providedIn: 'root' })
export class BookingService {
  private readonly apiUrl = 'http://localhost:5282/api';

  constructor(private http: HttpClient) {}

  sendChat(sessionId: string, context: string, message: string): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(`${this.apiUrl}/chat`, {
      sessionId,
      context,
      message,
    });
  }

  getClinicAppointments(): Observable<ClinicAppointment[]> {
    return this.http.get<ClinicAppointment[]>(`${this.apiUrl}/clinic/appointments`);
  }

  cancelClinicAppointment(id: number): Observable<unknown> {
    return this.http.delete(`${this.apiUrl}/clinic/appointments/${id}`);
  }

  getFlowers(): Observable<FlowerItem[]> {
    return this.http.get<FlowerItem[]>(`${this.apiUrl}/flowers`);
  }

  getFlowerOrders(): Observable<FlowerOrder[]> {
    return this.http.get<FlowerOrder[]>(`${this.apiUrl}/flowers/orders`);
  }

  cancelFlowerOrder(id: number): Observable<unknown> {
    return this.http.delete(`${this.apiUrl}/flowers/orders/${id}`);
  }
}
