import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ChatMessage, ChatResponse, Meta, RecommendationResponse, TripRequest } from './models';

/** All calls go to /api, which the dev server proxies to the .NET API (see proxy.conf.json). */
@Injectable({ providedIn: 'root' })
export class TravelApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api';

  getMeta(): Observable<Meta> {
    return this.http.get<Meta>(`${this.base}/meta`);
  }

  recommend(request: TripRequest): Observable<RecommendationResponse> {
    return this.http.post<RecommendationResponse>(`${this.base}/recommendations`, request);
  }

  chat(messages: ChatMessage[]): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(`${this.base}/agent/chat`, { messages });
  }
}
