import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, signal } from '@angular/core';
import { DestinationRecommendation, FlightOption } from '../core/models';
import { duration, money, shortDate, time } from '../core/format';

@Component({
  selector: 'app-recommendation-card',
  template: `
    @let r = rec();
    <article class="rec-card" [class.compact]="compact()">
      <header class="rec-head">
        <div class="rank">#{{ rank() }}</div>
        <div class="title">
          <h3>{{ r.city }} <span class="country">{{ r.country }}</span></h3>
          <p class="desc">{{ r.description }}</p>
          <div class="tags">
            <span class="chip" [class.intl]="!r.isDomestic">{{ r.isDomestic ? 'Domestic' : 'International' }}</span>
            @for (t of r.tags; track t) { <span class="chip">{{ t }}</span> }
          </div>
        </div>
        <div class="score" [title]="scoreTitle()">
          <strong>{{ r.score.total | number: '1.0-0' }}</strong><small>/100</small>
          <span class="score-label">match</span>
        </div>
      </header>

      <section class="stats">
        <div class="stat">
          <span class="stat-icon">{{ weatherIcon() }}</span>
          <div>
            <div class="stat-main">{{ r.weather.avgHighC | number: '1.0-0' }}° / {{ r.weather.avgLowC | number: '1.0-0' }}°C</div>
            <div class="stat-sub">{{ r.weather.conditions }} · rain {{ r.weather.rainRisk * 100 | number: '1.0-0' }}%</div>
            <div class="stat-src">{{ r.weather.source }}</div>
          </div>
        </div>
        <div class="stat">
          <span class="stat-icon">💰</span>
          <div class="grow">
            <div class="stat-main">{{ money(r.cost.total) }}
              <span class="badge" [class.ok]="r.withinBudget" [class.over]="!r.withinBudget">
                {{ r.withinBudget ? 'Within budget' : 'Over budget' }}
              </span>
            </div>
            <div class="budget-bar"><span [style.width.%]="budgetPct()" [class.over]="!r.withinBudget"></span></div>
            <div class="stat-sub">
              ✈ {{ money(r.cost.flights) }} · 🏨 {{ money(r.cost.hotel) }} · 🍽 {{ money(r.cost.dailyExpenses) }}
            </div>
          </div>
        </div>
      </section>

      <ul class="reasons">
        @for (reason of r.reasons; track $index) { <li>{{ reason }}</li> }
      </ul>

      @if (!compact()) {
        <section class="block">
          <div class="block-head">
            <h4>✈️ Flights</h4>
            <button class="link" (click)="showAllFlights.set(!showAllFlights())">
              {{ showAllFlights() ? 'Show best only' : 'More options' }}
            </button>
          </div>
          <div class="flights">
            <div>
              <div class="leg-label">Outbound</div>
              @for (f of visible(r.outboundFlights); track f.flightNumber + f.departure) {
                <ng-container *ngTemplateOutlet="flightTpl; context: { $implicit: f }" />
              }
            </div>
            <div>
              <div class="leg-label">Return</div>
              @for (f of visible(r.returnFlights); track f.flightNumber + f.departure) {
                <ng-container *ngTemplateOutlet="flightTpl; context: { $implicit: f }" />
              }
            </div>
          </div>
        </section>

        <section class="block">
          <h4>🏨 Hotels</h4>
          <div class="hotels">
            @for (h of r.hotels; track h.id) {
              <div class="hotel">
                @if (h.tag) { <span class="tag" [attr.data-tag]="h.tag">{{ h.tag }}</span> }
                <div class="hotel-name">{{ h.name }}</div>
                <div class="hotel-meta">{{ stars(h.stars) }} · ⭐ {{ h.rating }} · {{ h.area }}</div>
                <div class="hotel-price">{{ money(h.pricePerNight) }} <small>/ night{{ h.rooms > 1 ? ' / room' : '' }}</small></div>
                <div class="hotel-total">{{ money(h.totalPrice) }} for {{ h.nights }} nights{{ h.rooms > 1 ? ', ' + h.rooms + ' rooms' : '' }}</div>
                <div class="amenities">{{ h.amenities.slice(0, 4).join(' · ') }}</div>
              </div>
            }
          </div>
        </section>
      } @else {
        <div class="compact-summary">
          @if (r.outboundFlights[0]; as f) {
            <span>✈ {{ f.airline }} {{ f.stops === 0 ? 'non-stop' : 'via ' + f.via }} · {{ money(f.pricePerPerson) }}/person</span>
          }
          @if (r.hotels[0]; as h) {
            <span>🏨 {{ h.name }} · {{ money(h.pricePerNight) }}/night</span>
          }
        </div>
      }
    </article>

    <ng-template #flightTpl let-f>
      <div class="flight">
        <div class="airline">
          <strong>{{ f.airline }}</strong>
          <small>{{ f.flightNumber }}</small>
          @if (f.tag) { <span class="tag" [attr.data-tag]="f.tag">{{ f.tag }}</span> }
        </div>
        <div class="route">
          <span><b>{{ time(f.departure) }}</b> {{ f.from }}</span>
          <span class="line">{{ duration(f.durationMinutes) }}<br />{{ f.stops === 0 ? 'non-stop' : '1 stop · ' + f.via }}</span>
          <span><b>{{ time(f.arrival) }}</b> {{ f.to }}</span>
        </div>
        <div class="price">{{ money(f.pricePerPerson) }}<small>{{ shortDate(f.departure) }} · per person</small></div>
      </div>
    </ng-template>
  `,
  imports: [DecimalPipe, NgTemplateOutlet],
})
export class RecommendationCard {
  readonly rec = input.required<DestinationRecommendation>();
  readonly rank = input(1);
  readonly compact = input(false);

  readonly showAllFlights = signal(false);

  protected readonly money = money;
  protected readonly duration = duration;
  protected readonly time = time;
  protected readonly shortDate = shortDate;

  readonly budgetPct = computed(() => {
    const c = this.rec().cost;
    return Math.min(100, Math.round((c.total / c.budget) * 100));
  });

  readonly scoreTitle = computed(() => {
    const s = this.rec().score;
    return `Weather ${s.weather}/50 · Budget ${s.budget}/40 · Value ${s.value}/10`;
  });

  readonly weatherIcon = computed(() => {
    const w = this.rec().weather;
    if (w.avgLowC <= 0) return '❄️';
    if (w.rainRisk >= 0.5) return '🌧️';
    if (w.avgHighC >= 30) return '☀️';
    if (w.avgHighC >= 20) return '🌤️';
    return '🍃';
  });

  visible(list: FlightOption[]): FlightOption[] {
    return this.showAllFlights() ? list : list.slice(0, 1);
  }

  stars(n: number): string {
    return '★'.repeat(n);
  }
}
