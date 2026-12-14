const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export const money = (n: number | null | undefined): string => inr.format(n ?? 0);

export const duration = (minutes: number): string => `${Math.floor(minutes / 60)}h ${minutes % 60}m`;

export const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });

export const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const toIsoDate = (d: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const addDays = (d: Date, days: number): Date => {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
};

export const WEATHER_OPTIONS = [
  { value: 'any', label: 'Pleasant', icon: '🌤️' },
  { value: 'warm', label: 'Warm & sunny', icon: '☀️' },
  { value: 'beach', label: 'Beach', icon: '🏖️' },
  { value: 'mild', label: 'Mild', icon: '🌸' },
  { value: 'cool', label: 'Cool hills', icon: '🍃' },
  { value: 'snow', label: 'Snow', icon: '❄️' },
] as const;
