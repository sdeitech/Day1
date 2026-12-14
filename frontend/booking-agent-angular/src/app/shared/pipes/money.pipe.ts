import { Pipe, PipeTransform } from '@angular/core';

/** Formats an amount as currency using the browser locale. `{{ 12.5 | money:'USD' }}` -> "$12.50". */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(value: number | string | null | undefined, currency: string | null | undefined = 'USD'): string {
    if (value === null || value === undefined || value === '') return '';
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return String(value);
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(n);
    } catch {
      return `${n.toFixed(2)} ${currency ?? ''}`.trim();
    }
  }
}
