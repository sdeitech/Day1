import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { apiUrl } from '../core/config/app-config';
import { OrderDto } from '../core/models/api.models';

@Injectable({ providedIn: 'root' })
export class OrdersService {
  private readonly http = inject(HttpClient);

  list(): Observable<OrderDto[]> {
    return this.http.get<OrderDto[]>(apiUrl('/api/orders'));
  }
  get(id: string): Observable<OrderDto> {
    return this.http.get<OrderDto>(apiUrl(`/api/orders/${id}`));
  }
  cancel(id: string): Observable<OrderDto> {
    return this.http.post<OrderDto>(apiUrl(`/api/orders/${id}/cancel`), {});
  }
}
