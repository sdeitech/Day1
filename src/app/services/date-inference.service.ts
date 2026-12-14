import { Injectable } from '@angular/core';
import { FollowUpDateField } from '../models/consultation.model';

/**
 * Performs deterministic TypeScript date calculations for follow-up phrases
 * relative to a given consultation date (YYYY-MM-DD).
 *
 * Key rule: Date ranges (such as "next week" or "next month") must populate
 * start_date and end_date and leave actual_date as null.
 */
@Injectable({
  providedIn: 'root'
})
export class DateInferenceService {
  private readonly wordToNumberMap: Record<string, number> = {
    a: 1,
    an: 1,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    fourteen: 14,
    fifteen: 15,
    twenty: 20,
    thirty: 30
  };

  private readonly monthNames: Record<string, number> = {
    january: 0, jan: 0,
    february: 1, feb: 1,
    march: 2, mar: 2,
    april: 3, apr: 3,
    may: 4,
    june: 5, jun: 5,
    july: 6, jul: 6,
    august: 7, aug: 7,
    september: 8, sep: 8, sept: 8,
    october: 9, oct: 9,
    november: 10, nov: 10,
    december: 11, dec: 11
  };

  private readonly weekdayNames: Record<string, number> = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6
  };

  /**
   * Resolves a follow-up phrase against consultationDateIso (YYYY-MM-DD).
   * Always uses UTC date arithmetic so local timezones never shift calendar dates.
   */
  resolveFollowUpPhrase(
    phrase: string | null | undefined,
    consultationDateIso: string,
    source: string | null
  ): FollowUpDateField {
    const cleaned = phrase?.trim() ?? '';
    if (!cleaned) {
      return this.createMissingFollowUp();
    }

    const baseDate = this.parseIsoDate(consultationDateIso) ?? this.getTodayUtcDate();
    const lower = cleaned.toLowerCase();

    // 1. Check explicit ISO date (e.g., "2026-12-20")
    const isoMatch = cleaned.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (isoMatch) {
      return {
        original_phrase: cleaned,
        start_date: null,
        end_date: null,
        actual_date: isoMatch[1],
        status: 'extracted',
        source,
        confirmed: true
      };
    }

    // 2. Check explicit month-day-year (e.g., "20 December 2026" or "December 20, 2026")
    const explicitDate = this.parseExplicitDatePhrase(lower, baseDate.getUTCFullYear());
    if (explicitDate) {
      return {
        original_phrase: cleaned,
        start_date: null,
        end_date: null,
        actual_date: this.formatIsoDate(explicitDate),
        status: 'extracted',
        source,
        confirmed: true
      };
    }

    // 3. "next week" -> upcoming Monday to Sunday (date range, actual_date stays null)
    if (/\bnext\s+week\b/.test(lower)) {
      const isoWeekday = baseDate.getUTCDay() === 0 ? 7 : baseDate.getUTCDay();
      const daysUntilNextMonday = 8 - isoWeekday;
      const startDate = this.addDays(baseDate, daysUntilNextMonday);
      const endDate = this.addDays(startDate, 6);

      return {
        original_phrase: cleaned,
        start_date: this.formatIsoDate(startDate),
        end_date: this.formatIsoDate(endDate),
        actual_date: null,
        status: 'inferred',
        source,
        confirmed: false,
        review_note: 'Inferred calendar week range. Confirm exact appointment date.'
      };
    }

    // 4. "next month" -> first day to last day of next month (date range, actual_date stays null)
    if (/\bnext\s+month\b/.test(lower)) {
      const year = baseDate.getUTCFullYear();
      const month = baseDate.getUTCMonth();
      const startDate = new Date(Date.UTC(year, month + 1, 1));
      const endDate = new Date(Date.UTC(year, month + 2, 0));

      return {
        original_phrase: cleaned,
        start_date: this.formatIsoDate(startDate),
        end_date: this.formatIsoDate(endDate),
        actual_date: null,
        status: 'inferred',
        source,
        confirmed: false,
        review_note: 'Inferred next month range. Confirm exact appointment date.'
      };
    }

    // 5. "this weekend" -> upcoming Saturday to Sunday
    if (/\b(this\s+)?weekend\b/.test(lower)) {
      const day = baseDate.getUTCDay();
      const daysUntilSaturday = (6 - day + 7) % 7;
      const saturday = this.addDays(baseDate, daysUntilSaturday);
      const sunday = this.addDays(saturday, 1);

      return {
        original_phrase: cleaned,
        start_date: this.formatIsoDate(saturday),
        end_date: this.formatIsoDate(sunday),
        actual_date: null,
        status: 'inferred',
        source,
        confirmed: false,
        review_note: 'Inferred weekend range. Confirm exact appointment date.'
      };
    }

    // 6. "tomorrow" / "today"
    if (/\btomorrow\b/.test(lower)) {
      const target = this.addDays(baseDate, 1);
      return {
        original_phrase: cleaned,
        start_date: null,
        end_date: null,
        actual_date: this.formatIsoDate(target),
        status: 'inferred',
        source,
        confirmed: false
      };
    }

    if (/\btoday\b/.test(lower)) {
      return {
        original_phrase: cleaned,
        start_date: null,
        end_date: null,
        actual_date: this.formatIsoDate(baseDate),
        status: 'inferred',
        source,
        confirmed: false
      };
    }

    // 7. Relative day offsets: "after five days", "in 3 days", "5 days later"
    const dayRangeMatch = lower.match(/(?:after|in)\s+(\d+|[a-z]+)\s*(?:to|-)\s*(\d+|[a-z]+)\s+days?\b/);
    if (dayRangeMatch) {
      const minDays = this.parseNumberToken(dayRangeMatch[1]);
      const maxDays = this.parseNumberToken(dayRangeMatch[2]);
      if (minDays !== null && maxDays !== null) {
        return {
          original_phrase: cleaned,
          start_date: this.formatIsoDate(this.addDays(baseDate, minDays)),
          end_date: this.formatIsoDate(this.addDays(baseDate, maxDays)),
          actual_date: null,
          status: 'inferred',
          source,
          confirmed: false,
          review_note: 'Inferred day range. Confirm exact appointment date.'
        };
      }
    }

    const singleDaysMatch = lower.match(/(?:after|in)\s+(\d+|[a-z]+)\s+days?\b|\b(\d+|[a-z]+)\s+days?\s+later\b/);
    if (singleDaysMatch) {
      const token = singleDaysMatch[1] || singleDaysMatch[2];
      const days = this.parseNumberToken(token);
      if (days !== null) {
        const target = this.addDays(baseDate, days);
        return {
          original_phrase: cleaned,
          start_date: null,
          end_date: null,
          actual_date: this.formatIsoDate(target),
          status: 'inferred',
          source,
          confirmed: false
        };
      }
    }

    // 8. Relative week offsets: "after 2 weeks", "in a week" -> represent as week window or inferred date
    const weekOffsetMatch = lower.match(/(?:after|in)\s+(\d+|[a-z]+)\s+weeks?\b/);
    if (weekOffsetMatch) {
      const weeks = this.parseNumberToken(weekOffsetMatch[1]);
      if (weeks !== null) {
        const target = this.addDays(baseDate, weeks * 7);
        return {
          original_phrase: cleaned,
          start_date: null,
          end_date: null,
          actual_date: this.formatIsoDate(target),
          status: 'inferred',
          source,
          ambiguous: true,
          confirmed: false,
          review_note: `Inferred as ${weeks * 7} days from consultation date. Confirm with doctor.`
        };
      }
    }

    // 9. Named weekday: "next Monday", "on Friday"
    const weekdayMatch = lower.match(/\b(?:next|on|this)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    if (weekdayMatch) {
      const targetDay = this.weekdayNames[weekdayMatch[1]];
      const currentDay = baseDate.getUTCDay();
      let delta = (targetDay - currentDay + 7) % 7;
      if (delta === 0) {
        delta = 7;
      }
      const targetDate = this.addDays(baseDate, delta);

      return {
        original_phrase: cleaned,
        start_date: null,
        end_date: null,
        actual_date: this.formatIsoDate(targetDate),
        status: 'inferred',
        source,
        ambiguous: lower.includes('next'),
        confirmed: false,
        review_note: lower.includes('next')
          ? 'Weekday with "next" can be ambiguous; confirm exact date.'
          : null
      };
    }

    // 10. Unresolvable or vague phrase: flag for doctor review without fabricating dates
    return {
      original_phrase: cleaned,
      start_date: null,
      end_date: null,
      actual_date: null,
      status: 'inferred',
      source,
      ambiguous: true,
      confirmed: false,
      review_note: 'Follow-up timeframe is ambiguous and could not be converted into a date.'
    };
  }

  /**
   * Returns a standardized missing follow-up object.
   */
  createMissingFollowUp(): FollowUpDateField {
    return {
      original_phrase: null,
      start_date: null,
      end_date: null,
      actual_date: null,
      status: 'missing',
      source: null,
      confirmed: false
    };
  }

  /**
   * Returns today's date formatted as YYYY-MM-DD.
   */
  getTodayIsoDate(): string {
    return this.formatIsoDate(this.getTodayUtcDate());
  }

  private getTodayUtcDate(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }

  private parseIsoDate(isoDate: string): Date | null {
    const match = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date;
  }

  private parseExplicitDatePhrase(lower: string, defaultYear: number): Date | null {
    // Pattern: "20 december 2026" or "20 dec"
    const dayFirst = lower.match(/\b(\d{1,2})\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)(?:\s+(\d{4}))?\b/);
    if (dayFirst) {
      const day = Number(dayFirst[1]);
      const month = this.monthNames[dayFirst[2]];
      const year = dayFirst[3] ? Number(dayFirst[3]) : defaultYear;
      const date = new Date(Date.UTC(year, month, day));
      if (date.getUTCMonth() === month && date.getUTCDate() === day) {
        return date;
      }
    }

    // Pattern: "december 20, 2026"
    const monthFirst = lower.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/);
    if (monthFirst) {
      const month = this.monthNames[monthFirst[1]];
      const day = Number(monthFirst[2]);
      const year = monthFirst[3] ? Number(monthFirst[3]) : defaultYear;
      const date = new Date(Date.UTC(year, month, day));
      if (date.getUTCMonth() === month && date.getUTCDate() === day) {
        return date;
      }
    }

    return null;
  }

  private parseNumberToken(token: string | undefined): number | null {
    if (!token) {
      return null;
    }
    const clean = token.trim().toLowerCase();
    if (/^\d+$/.test(clean)) {
      return Number(clean);
    }
    return this.wordToNumberMap[clean] ?? null;
  }

  private addDays(date: Date, days: number): Date {
    const result = new Date(date.getTime());
    result.setUTCDate(result.getUTCDate() + days);
    return result;
  }

  private formatIsoDate(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
