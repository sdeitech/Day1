import { Component, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { ShipmentData, ShipmentExtractResponse } from './models';
import { HighlightTextareaComponent } from './highlight-textarea.component';
import { OutputRow, Span, StructuredOutputComponent, buildJson, buildSpans, makeRow } from './structured-output.component';

const SAMPLE = `Agent: Hello, thanks for calling QuickMove Logistics. How can I help?
Customer: Hi, this is Amit Sharma from Tata Steel Pvt Ltd. I need to send a consignment of steel pipes from Mumbai, pincode 400001, to Delhi 110037.
Agent: Sure. How many packages and what's the total weight?
Customer: 25 pallets, total weight is about 12 tons. Each pallet is 120x100x90 cm.
Agent: Is the cargo hazardous?
Customer: No, not hazardous.
Agent: When do you want the pickup, and any vehicle preference?
Customer: Pickup tomorrow please. A 32 ft container truck would be good, and we need transit insurance.
Agent: Your contact number and email?
Customer: 98765 43210, amit.sharma@tatasteel.com`;

interface Field { key: keyof ShipmentData; label: string; required: boolean; fmt?: (v: unknown) => string; }
interface Group { title: string; fields: Field[]; }

const yn = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : '');

@Component({
  selector: 'app-shipment',
  standalone: true,
  imports: [StructuredOutputComponent, HighlightTextareaComponent],
  template: `
    <section class="left">
      <div class="head">
        <h2>Customer–agent conversation</h2>
        <button class="ghost" (click)="loadSample()">Load sample</button>
      </div>
      <p class="hint">Paste or type the shipment-booking conversation (<code>Agent:</code> / <code>Customer:</code> prefixes work best). The agent extracts the booking details.</p>
      <app-highlight-textarea class="ta" [(value)]="transcript" [spans]="spans()" placeholder="Customer: I need to ship 20 boxes of tiles from Morbi to Pune..." />
      @if (spans().length) { <div class="legend">Highlighted in the conversation: <mark class="e">extracted</mark> <mark class="i">inferred</mark></div> }
      <div class="actions">
        <button class="primary" (click)="extract()" [disabled]="loading() || !transcript().trim()">{{ loading() ? 'Extracting…' : 'Extract details' }}</button>
        <button class="ghost" (click)="clear()" [disabled]="loading()">Clear</button>
        <span class="count">{{ transcript().length }} chars</span>
      </div>
      @if (error()) { <div class="err">{{ error() }}</div> }
    </section>

    <section class="right">
      @if (!result()) {
        <div class="empty">
          <div class="big">🚚</div>
          <p>The shipment booking will appear here.</p>
          <small>Required fields are marked <b class="star">*</b> and highlighted if they were not found.</small>
        </div>
      } @else {
        <div class="head">
          <h2>Shipment booking</h2>
          <span class="pill" [class.ok]="missing().length === 0">{{ missing().length === 0 ? '✓ all required fields found' : missing().length + ' required missing' }}</span>
        </div>
        <p class="hint">Engine: <b>{{ result()!.mode === 'mock' ? 'offline rule-based extractor' : result()!.mode }}</b></p>
        @if (result()!.warning) { <div class="warn">{{ result()!.warning }}</div> }

        <app-structured-output [rows]="rows()" />

        <details class="json">
          <summary>JSON output</summary>
          <button class="ghost small" (click)="copy()">{{ copied() ? 'Copied ✓' : 'Copy JSON' }}</button>
          <pre>{{ json() }}</pre>
        </details>
      }
    </section>
  `,
  styles: [`
    :host { display: grid; grid-template-columns: minmax(340px, 1fr) minmax(400px, 1.2fr); height: 100%; min-height: 0; }
    section { padding: 18px; overflow-y: auto; min-height: 0; }
    .left { background: #fff; border-right: 1px solid #e8eaf0; display: flex; flex-direction: column; } .right { background: #f1f3f9; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    h2 { font-size: 15px; margin: 0; } h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; margin: 18px 0 8px; }
    .hint { font-size: 12.5px; color: #6b7280; margin: 6px 0 10px; } code { background: #eef0f6; padding: 1px 5px; border-radius: 4px; }
    .ta { flex: 1; min-height: 300px; }
    .legend { margin-top: 8px; font-size: 12px; color: #6b7280; } .legend mark { padding: 1px 8px; border-radius: 99px; color: #1f2937; font-size: 11.5px; } .legend .e { background: #bbf7d0; } .legend .i { background: #fde68a; }
    textarea { flex: 1; min-height: 300px; width: 100%; resize: none; border: 1px solid #d5d9e4; border-radius: 12px; padding: 12px 14px; font: 13.5px/1.55 ui-monospace, Consolas, monospace; outline: none; }
    textarea:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
    .actions { display: flex; gap: 8px; align-items: center; margin-top: 12px; } .count { margin-left: auto; font-size: 12px; color: #9ca3af; }
    button { font: inherit; font-size: 14px; border-radius: 10px; padding: 9px 16px; cursor: pointer; }
    .primary { border: 0; background: #4f46e5; color: #fff; font-weight: 600; } .primary:disabled { background: #a5b4fc; cursor: default; }
    .ghost { border: 1px solid #d5d9e4; background: #fff; } .ghost:hover:not(:disabled) { background: #f3f4f8; } .small { padding: 4px 10px; font-size: 12px; }
    .err { margin-top: 10px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 8px 12px; border-radius: 10px; font-size: 13px; }
    .warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 8px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 8px; }
    .empty { height: 100%; display: grid; place-content: center; text-align: center; color: #6b7280; gap: 4px; } .big { font-size: 42px; }
    .star, i { color: #dc2626; font-style: normal; }
    .pill { font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 99px; background: #fee2e2; color: #991b1b; } .pill.ok { background: #dcfce7; color: #166534; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
    .f { background: #fff; border: 1px solid #e8eaf0; border-radius: 12px; padding: 8px 12px; }
    .f label { display: block; font-size: 11.5px; color: #6b7280; margin-bottom: 2px; } .f div { font-size: 14.5px; font-weight: 500; word-break: break-word; }
    .miss { background: #fef2f2 !important; border-color: #fca5a5 !important; } .miss div { color: #b91c1c; }
    .json { margin-top: 18px; } .json summary { cursor: pointer; font-size: 13px; color: #4b5563; margin-bottom: 8px; }
    pre { background: #1f2937; color: #e5e7eb; border-radius: 12px; padding: 12px; font-size: 12px; overflow: auto; max-height: 360px; }
    @media (max-width: 860px) { :host { grid-template-columns: 1fr; height: auto; } }
  `],
})
export class ShipmentComponent {
  private api = inject(ApiService);

  readonly groups: Group[] = [
    { title: 'Customer', fields: [
      { key: 'customer_name', label: 'Customer name', required: true }, { key: 'company', label: 'Company', required: true },
      { key: 'contact_phone', label: 'Contact phone', required: true }, { key: 'contact_email', label: 'Contact email', required: false } ] },
    { title: 'Route', fields: [
      { key: 'origin_city', label: 'Origin city', required: true }, { key: 'origin_pincode', label: 'Origin pincode', required: true },
      { key: 'destination_city', label: 'Destination city', required: true }, { key: 'destination_pincode', label: 'Destination pincode', required: true } ] },
    { title: 'Cargo', fields: [
      { key: 'commodity', label: 'Commodity', required: true }, { key: 'package_type', label: 'Package type', required: false },
      { key: 'package_count', label: 'Package count', required: true }, { key: 'weight_kg', label: 'Weight (kg)', required: true, fmt: v => Number(v).toLocaleString('en-IN') + ' kg' },
      { key: 'dimensions', label: 'Dimensions', required: false }, { key: 'hazardous', label: 'Hazardous', required: true, fmt: yn } ] },
    { title: 'Pickup & service', fields: [
      { key: 'pickup_date', label: 'Pickup date', required: true }, { key: 'vehicle_type', label: 'Vehicle type', required: false },
      { key: 'insurance_required', label: 'Insurance required', required: false, fmt: yn } ] },
  ];

  transcript = signal('');
  /** the exact text that was analysed - highlights are only shown while the box still holds it */
  analyzed = signal('');
  loading = signal(false);
  error = signal<string | null>(null);
  result = signal<ShipmentExtractResponse | null>(null);
  copied = signal(false);

  missing = computed(() => this.result()?.missingRequired ?? []);
  json = computed(() => buildJson(this.result()?.data ?? {}, this.rows()));

  rows = computed<OutputRow[]>(() => {
    const r = this.result();
    if (!r) return [];
    const inf = new Set(r.inferred ?? []);
    return this.groups.flatMap(g => g.fields.map(f => {
      const v = r.data[f.key];
      const empty = v === null || v === undefined || v === "";
      return makeRow(f.key, empty ? null : f.fmt ? f.fmt(v) : String(v), f.required, inf);
    }));
  });

  spans = computed<Span[]>(() => {
    const r = this.result();
    return r && this.analyzed() === this.transcript() ? buildSpans(this.transcript(), this.rows(), r.evidence ?? {}) : [];
  });

  loadSample(): void { this.transcript.set(SAMPLE); }
  clear(): void { this.transcript.set(''); this.result.set(null); this.error.set(null); }

  extract(): void {
    const sent = this.transcript();
    this.loading.set(true);
    this.error.set(null);
    this.api.extractShipment(sent).subscribe({
      next: r => { this.analyzed.set(sent); this.result.set(r); this.loading.set(false); },
      error: e => {
        this.error.set(e?.error?.error ?? 'Could not reach the API. Is the backend running on port 5080?');
        this.loading.set(false);
      },
    });
  }

  copy(): void {
    navigator.clipboard?.writeText(this.json()).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    });
  }
}
