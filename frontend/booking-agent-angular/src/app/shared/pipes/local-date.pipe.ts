import { Pipe, PipeTransform } from '@angular/core';

export type LocalDateFormat = 'datetime' | 'date' | 'time';

/** Formats an ISO-8601 UTC timestamp in the user's (or an explicit) time zone. */
@Pipe({ name: 'localDate' })
export class LocalDatePipe implements PipeTransform {
  transform(value: string | Date | null | undefined, format: LocalDateFormat = 'datetime', timeZone?: string): string {
    if (!value) return '';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const opts: Intl.DateTimeFormatOptions = { timeZone };
    if (format !== 'time') Object.assign(opts, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
    if (format !== 'date') Object.assign(opts, { hour: 'numeric', minute: '2-digit' });
    try {
      return new Intl.DateTimeFormat(undefined, opts).format(d);
    } catch {
      return d.toISOString();
    }
  }
}
