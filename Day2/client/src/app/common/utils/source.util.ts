import { Source } from '../models/intake.interface';

/** 9.4 → "0:09.4" */
const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** "Input 1 · chars 42–58 · 0:03.1–0:05.4", or why it couldn't be traced. */
export function sourceLabel(s: Source | null | undefined): string {
  if (!s) return '';
  if (!s.verified) return 'Not found word-for-word in the input';
  const parts = [`Input ${s.input + 1}`, `chars ${s.start}–${s.end}`];
  if (s.time) parts.push(`${clock(s.time.start)}–${clock(s.time.end)}`);
  if (s.match !== 'exact') parts.push(s.match === 'case_insensitive' ? 'case differs' : 'approximate match');
  return parts.join(' · ');
}

const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Short time chip for speech: "0:09–0:12". */
export const timeChip = (s: Source | null | undefined): string => (s?.time ? `${mmss(s.time.start)}–${mmss(s.time.end)}` : '');
