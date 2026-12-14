import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TravelApiService } from '../core/travel-api.service';
import { Origin, RecommendationResponse, TripRequest, WeatherPreference } from '../core/models';
import { WEATHER_OPTIONS, addDays, money, toIsoDate } from '../core/format';
import { RecommendationCard } from './recommendation-card';

@Component({
  selector: 'app-search-panel',
  imports: [FormsModule, RecommendationCard],
  template: `
    <form class="card search-form" (ngSubmit)="search()" #f="ngForm">
      <div class="grid">
        <label>
          <span>Flying from</span>
          <select name="origin" [(ngModel)]="model.originCode" required>
            @for (o of origins(); track o.code) { <option [value]="o.code">{{ o.city }} ({{ o.code }})</option> }
          </select>
        </label>
        <label>
          <span>Depart</span>
          <input type="date" name="dep" [(ngModel)]="model.departureDate" [min]="today" required />
        </label>
        <label>
          <span>Return</span>
          <input type="date" name="ret" [(ngModel)]="model.returnDate" [min]="model.departureDate" required />
        </label>
        <label>
          <span>Travellers</span>
          <input type="number" name="trav" [(ngModel)]="model.travelers" min="1" max="9" required />
        </label>
      </div>

      <label class="full">
        <span>Total budget (flights + hotel + spending) — {{ money(model.totalBudget) }}</span>
        <div class="budget-row">
          <input type="range" name="budgetRange" min="20000" max="500000" step="5000" [(ngModel)]="model.totalBudget" />
          <input type="number" name="budget" class="budget-input" [(ngModel)]="model.totalBudget" min="5000" step="1000" />
        </div>
        <div class="quick">
          @for (b of quickBudgets; track b) {
            <button type="button" class="pill" [class.active]="model.totalBudget === b" (click)="model.totalBudget = b">{{ money(b) }}</button>
          }
        </div>
      </label>

      <div class="full">
        <span class="label">What weather do you want?</span>
        <div class="weather-options">
          @for (w of weatherOptions; track w.value) {
            <button type="button" class="weather-btn" [class.active]="model.weather === w.value" (click)="setWeather(w.value)">
              <span class="w-icon">{{ w.icon }}</span>{{ w.label }}
            </button>
          }
        </div>
      </div>

      <div class="grid">
        <label>
          <span>Min day temp °C <small>(optional)</small></span>
          <input type="number" name="minT" [(ngModel)]="model.minTempC" placeholder="e.g. 18" />
        </label>
        <label>
          <span>Max day temp °C <small>(optional)</small></span>
          <input type="number" name="maxT" [(ngModel)]="model.maxTempC" placeholder="e.g. 28" />
        </label>
        <label class="check">
          <input type="checkbox" name="intl" [(ngModel)]="model.includeInternational" />
          <span>Include international</span>
        </label>
        <button class="primary" type="submit" [disabled]="loading() || f.invalid">
          {{ loading() ? 'Finding the best trips…' : 'Find best destinations' }}
        </button>
      </div>
    </form>

    @if (error()) { <div class="alert">{{ error() }}</div> }

    @if (loading()) {
      <div class="loading"><span class="spinner"></span> Checking weather, flights and hotels for every destination…</div>
    }

    @if (result(); as res) {
      <div class="results-head">
        <h2>Top {{ res.recommendations.length }} picks for {{ res.nights }} nights</h2>
        <p class="muted">{{ res.note }}</p>
      </div>
      @for (r of res.recommendations; track r.code; let i = $index) {
        <app-recommendation-card [rec]="r" [rank]="i + 1" />
      } @empty {
        <div class="card empty">No destination fits these filters. Try a bigger budget, other dates or a different weather type.</div>
      }
    }
  `,
})
export class SearchPanel {
  private readonly api = inject(TravelApiService);

  readonly origins = input<Origin[]>([]);

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly result = signal<RecommendationResponse | null>(null);

  protected readonly money = money;
  protected readonly weatherOptions = WEATHER_OPTIONS;
  protected readonly quickBudgets = [50000, 100000, 150000, 250000];
  protected readonly today = toIsoDate(new Date());

  model: TripRequest = {
    originCode: 'DEL',
    departureDate: toIsoDate(addDays(new Date(), 30)),
    returnDate: toIsoDate(addDays(new Date(), 35)),
    travelers: 2,
    totalBudget: 100000,
    weather: 'any',
    minTempC: null,
    maxTempC: null,
    includeInternational: true,
    maxResults: 5,
  };

  setWeather(w: WeatherPreference) {
    this.model.weather = w;
  }

  search() {
    this.loading.set(true);
    this.error.set(null);
    const request: TripRequest = {
      ...this.model,
      totalBudget: Number(this.model.totalBudget),
      travelers: Number(this.model.travelers),
      minTempC: this.model.minTempC === null || (this.model.minTempC as unknown) === '' ? null : Number(this.model.minTempC),
      maxTempC: this.model.maxTempC === null || (this.model.maxTempC as unknown) === '' ? null : Number(this.model.maxTempC),
    };
    this.api.recommend(request).subscribe({
      next: (res) => {
        this.result.set(res);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Could not reach the travel API. Is the .NET backend running on http://localhost:5080?');
        this.loading.set(false);
      },
    });
  }
}
