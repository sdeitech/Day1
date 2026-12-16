import { Component, computed, input, signal } from '@angular/core';

export interface ChartSeries { name: string; color: string; values: (number | null)[]; dashed?: boolean; width?: number; }
export interface ChartLine { y: number; label: string; color: string; }
export interface ChartMark { x: number; color: string; label?: string; }
export interface ChartDot { x: number; y: number; color: string; r?: number; }
export interface ChartBand { from: number; to: number; color: string; label?: string; }

const W = 900, PL = 46, PR = 14, PT = 14, PB = 28;

/** Small dependency-free SVG line chart: several series, limit lines, event marks, highlighted dots, shaded bands and a hover read-out. */
@Component({
  selector: 'app-line-chart',
  standalone: true,
  template: `
    <div class="box">
      <div class="legend">
        @for (s of series(); track s.name) { <span><i [style.background]="s.color" [class.dash]="s.dashed"></i>{{ s.name }}</span> }
        @for (l of lines(); track l.label) { <span><i class="dash" [style.background]="l.color"></i>{{ l.label }}</span> }
        @for (d of dotLegend(); track d.label) { <span><b [style.background]="d.color"></b>{{ d.label }}</span> }
      </div>
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + height()" preserveAspectRatio="none" (mousemove)="move($event)" (mouseleave)="hover.set(-1)" [style.height.px]="height()">
        @for (b of bands(); track $index) {
          <rect [attr.x]="x(b.from)" [attr.y]="PT" [attr.width]="x(b.to) - x(b.from)" [attr.height]="innerH()" [attr.fill]="b.color" opacity=".12" />
          @if (b.label) { <text [attr.x]="x(b.from) + 4" [attr.y]="PT + 11" class="tiny">{{ b.label }}</text> }
        }
        @for (t of yTicks(); track t) {
          <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="y(t)" [attr.y2]="y(t)" class="grid" />
          <text [attr.x]="PL - 6" [attr.y]="y(t) + 4" class="axis" text-anchor="end">{{ fmt(t) }}</text>
        }
        @for (i of xTicks(); track i) {
          <text [attr.x]="x(i)" [attr.y]="height() - 8" class="axis" text-anchor="middle">{{ short(labels()[i]) }}</text>
        }
        @for (m of marks(); track $index) {
          <line [attr.x1]="x(m.x)" [attr.x2]="x(m.x)" [attr.y1]="PT" [attr.y2]="height() - PB" [attr.stroke]="m.color" stroke-dasharray="3 3" opacity=".55" />
        }
        @for (l of lines(); track l.label) {
          <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="y(l.y)" [attr.y2]="y(l.y)" [attr.stroke]="l.color" stroke-dasharray="6 4" stroke-width="1.5" />
        }
        @for (p of paths(); track p.name) {
          <path [attr.d]="p.d" fill="none" [attr.stroke]="p.color" [attr.stroke-width]="p.width" [attr.stroke-dasharray]="p.dashed ? '5 4' : null" stroke-linejoin="round" />
        }
        @for (d of dots(); track $index) { <circle [attr.cx]="x(d.x)" [attr.cy]="y(d.y)" [attr.r]="d.r ?? 3.2" [attr.fill]="d.color" /> }
        @if (hover() >= 0) {
          <line [attr.x1]="x(hover())" [attr.x2]="x(hover())" [attr.y1]="PT" [attr.y2]="height() - PB" stroke="#6366f1" opacity=".5" />
        }
      </svg>
      @if (hover() >= 0) {
        <div class="tip">
          <b>{{ labels()[hover()] }}</b>
          @for (s of series(); track s.name) { @if (s.values[hover()] !== null && s.values[hover()] !== undefined) { <span><i [style.background]="s.color"></i>{{ s.name }}: {{ fmt(s.values[hover()]!) }}</span> } }
        </div>
      }
    </div>
  `,
  styles: [`
    .box { position: relative; }
    svg { width: 100%; display: block; background: #fff; border: 1px solid #e8eaf0; border-radius: 12px; }
    .grid { stroke: #eef0f6; stroke-width: 1; } .axis { fill: #9ca3af; font-size: 10.5px; } .tiny { fill: #6b7280; font-size: 10px; }
    .legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; color: #4b5563; margin: 0 2px 6px; }
    .legend span { display: inline-flex; align-items: center; gap: 5px; } .legend i { width: 16px; height: 3px; border-radius: 2px; display: inline-block; }
    .legend i.dash { background-image: repeating-linear-gradient(90deg, currentColor 0 4px, transparent 4px 7px); height: 2px; }
    .legend b { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
    .tip { position: absolute; top: 28px; right: 10px; background: rgba(31,41,55,.92); color: #fff; border-radius: 10px; padding: 6px 10px; font-size: 12px; display: grid; gap: 2px; pointer-events: none; }
    .tip i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; }
  `],
})
export class LineChartComponent {
  readonly W = W; readonly PL = PL; readonly PR = PR; readonly PT = PT; readonly PB = PB;
  labels = input.required<string[]>();
  series = input.required<ChartSeries[]>();
  lines = input<ChartLine[]>([]);
  marks = input<ChartMark[]>([]);
  dots = input<(ChartDot & { label?: string })[]>([]);
  bands = input<ChartBand[]>([]);
  height = input(220);
  yMin = input<number | null>(null);
  yMax = input<number | null>(null);
  hover = signal(-1);

  innerH = computed(() => this.height() - PT - PB);
  private range = computed(() => {
    const vals = this.series().flatMap(s => s.values).filter((v): v is number => v !== null && v !== undefined);
    const ys = [...vals, ...this.lines().map(l => l.y)];
    let lo = this.yMin() ?? Math.min(...ys), hi = this.yMax() ?? Math.max(...ys);
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-6) hi = lo + 1;
    const pad = (hi - lo) * 0.08;
    return { lo: this.yMin() ?? lo - pad, hi: this.yMax() ?? hi + pad };
  });

  x(i: number): number { const n = Math.max(1, this.labels().length - 1); return PL + (i * (W - PL - PR)) / n; }
  y(v: number): number { const { lo, hi } = this.range(); return PT + this.innerH() * (1 - (v - lo) / (hi - lo)); }

  yTicks = computed(() => {
    const { lo, hi } = this.range(); const step = niceStep((hi - lo) / 4);
    const out: number[] = []; for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(Math.round(t * 1000) / 1000);
    return out;
  });
  xTicks = computed(() => {
    const n = this.labels().length; if (n === 0) return [];
    const k = Math.min(7, n); return Array.from({ length: k }, (_, j) => Math.round((j * (n - 1)) / Math.max(1, k - 1)));
  });
  paths = computed(() => this.series().map(s => {
    let d = '', pen = false;
    s.values.forEach((v, i) => {
      if (v === null || v === undefined) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${this.x(i).toFixed(1)},${this.y(v).toFixed(1)}`; pen = true;
    });
    return { name: s.name, d, color: s.color, dashed: s.dashed, width: s.width ?? 2 };
  }));
  dotLegend = computed(() => {
    const seen = new Map<string, string>();
    for (const d of this.dots()) if (d.label && !seen.has(d.label)) seen.set(d.label, d.color);
    return [...seen].map(([label, color]) => ({ label, color }));
  });

  move(e: MouseEvent): void {
    const svg = e.currentTarget as SVGElement; const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) * W) / r.width; const n = this.labels().length;
    if (n === 0) return;
    this.hover.set(Math.max(0, Math.min(n - 1, Math.round(((px - PL) / (W - PL - PR)) * (n - 1)))));
  }

  fmt(v: number): string { return Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(1); }
  short(d: string): string { const p = d.split('-'); return p.length === 3 ? `${+p[2]} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+p[1] - 1]}` : d; }
}

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1))); const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
