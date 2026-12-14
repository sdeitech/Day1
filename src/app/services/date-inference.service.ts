import { Injectable } from '@angular/core';
import { FollowUpDateField } from '../models/consultation.model';

/**
 * Calculates concrete calendar dates or date ranges from relative follow-up phrases
 * (such as "Next week" or "After five days") using the consultation date.
 */
@Injectable({
  providedIn: 'root',
})
export class DateInferenceService {
  private readonly wordNumbers: Record<string, number> = {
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
    thirty: 30,
  };

  private readonly weekdayIndex: Record<string, number> = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };

  /**
   * Resolves a follow-up date field relative to consultationDate (YYYY-MM-DD).
   * Never auto-populates actual_date when the phrase represents an inferred date or range.
   */
  resolveFollowUpDate(
    followUp: FollowUpDateField,
    consultationDateStr: string
  ): FollowUpDateField {
    const phrase = followUp.original_phrase?.trim();
    if (!phrase) {
      return {
        original_phrase: null,
        start_date: null,
        end_date: null,
        actual_date: null,
        status: 'missing',
        source: null,
      };
    }

    const baseDate = this.parseIsoDate(consultationDateStr) ?? new Date();
    const lower = phrase.toLowerCase();

    // 1. Explicit ISO date (YYYY-MM-DD) -> extracted exact date
    const isoMatch = phrase.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (isoMatch) {
      const exact = isoMatch[1];
      return {
        ...followUp,
        start_date: exact,
        end_date: exact,
        actual_date: exact,
        status: 'extracted',
        needs_review: false,
      };
    }

    // 2. "Next week" -> Monday to Sunday of the following week (date range, actual_date = null)
    if (lower.includes('next week')) {
      // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6.
      const mondayOffset = (baseDate.getDay() + 6) % 7;
      const currentWeekMonday = this.addDays(baseDate, -mondayOffset);
      const nextWeekStart = this.addDays(currentWeekMonday, 7);
      const nextWeekEnd = this.addDays(nextWeekStart, 6);

      return {
        ...followUp,
        start_date: this.formatIsoDate(nextWeekStart),
        end_date: this.formatIsoDate(nextWeekEnd),
        actual_date: null,
        status: 'inferred',
        confirmed: false,
        needs_review: true,
      };
    }

    // 3. "Next month" -> 1st to last day of next calendar month (range, actual_date = null)
    if (lower.includes('next month')) {
      const nextMonthStart = new Date(baseDate.getFullYear(), baseDate.getMonth() + 1, 1);
      const nextMonthEnd = new Date(baseDate.getFullYear(), baseDate.getMonth() + 2, 0);

      return {
        ...followUp,
        start_date: this.formatIsoDate(nextMonthStart),
        end_date: this.formatIsoDate(nextMonthEnd),
        actual_date: null,
        status: 'inferred',
        confirmed: false,
        needs_review: true,
      };
    }

    // 4. "Tomorrow"
    if (lower === 'tomorrow') {
      const target = this.formatIsoDate(this.addDays(baseDate, 1));
      return {
        ...followUp,
        start_date: target,
        end_date: target,
        actual_date: null,
        status: 'inferred',
        confirmed: false,
        needs_review: true,
      };
    }

    // 5. "After N days" / "In N days" / "After N weeks" / "After N months"
    const relativeOffsetMatch = lower.match(
      /(?:after|in)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|thirty)\s+(days?|weeks?|months?)/
    );
    if (relativeOffsetMatch) {
      const count = this.parseCount(relativeOffsetMatch[1]);
      const unit = relativeOffsetMatch[2];

      let targetDate: Date;
      if (unit.startsWith('day')) {
        targetDate = this.addDays(baseDate, count);
      } else if (unit.startsWith('week')) {
        targetDate = this.addDays(baseDate, count * 7);
      } else {
        targetDate = new Date(
          baseDate.getFullYear(),
          baseDate.getMonth() + count,
          baseDate.getDate()
        );
      }

      const formatted = this.formatIsoDate(targetDate);
      return {
        ...followUp,
        start_date: formatted,
        end_date: formatted,
        actual_date: null,
        status: 'inferred',
        confirmed: false,
        needs_review: true,
      };
    }

    // 6. "Next Monday" .. "Next Sunday"
    const weekdayMatch = lower.match(
      /next\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)/
    );
    if (weekdayMatch) {
      const targetDay = this.weekdayIndex[weekdayMatch[1]];
      const currentDay = baseDate.getDay();
      let daysAhead = (targetDay - currentDay + 7) % 7;
      if (daysAhead === 0) {
        daysAhead = 7;
      }
      const target = this.formatIsoDate(this.addDays(baseDate, daysAhead));
      return {
        ...followUp,
        start_date: target,
        end_date: target,
        actual_date: null,
        status: 'inferred',
        confirmed: false,
        needs_review: true,
      };
    }

    // Fallback: ambiguous phrase remains unconfirmed for doctor review.
    return {
      ...followUp,
      actual_date: null,
      status: 'inferred',
      confirmed: false,
      needs_review: true,
    };
  }

  private parseCount(token: string): number {
    if (this.wordNumbers[token] !== undefined) {
      return this.wordNumbers[token];
    }
    const parsed = Number(token);
    return Number.isNaN(parsed) ? 1 : parsed;
  }

  private parseIsoDate(isoDate: string): Date | null {
    const match = isoDate?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    return new Date(year, month, day);
  }

  private addDays(date: Date, days: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  private formatIsoDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
