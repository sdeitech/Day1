import { IconName } from './icons';
import { WatchCondition } from './watch-condition.type';

export const humanKey = (key: unknown): string => String(key ?? '').replace(/_/g, ' ');

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

type Input = Record<string, unknown>;
const s = (v: unknown) => String(v ?? '');

/** How each agent tool is described in the live step list. */
const TOOLS: Record<string, { icon: IconName; label: (i: Input) => string }> = {
  get_weather: { icon: 'cloud', label: (i) => `Checking the weather in ${s(i['location']) || '…'}` },
  web_search: { icon: 'search', label: (i) => (i['query'] ? `Searching the web for “${s(i['query'])}”` : 'Searching the web') },
  web_fetch: { icon: 'globe', label: (i) => (i['url'] ? `Reading ${hostOf(s(i['url']))}` : 'Reading a web page') },
  remember: { icon: 'bookmark', label: (i) => `Remembering your ${humanKey(i['key'])}` },
  forget: { icon: 'trash', label: (i) => `Forgetting your ${humanKey(i['key'])}` },
  ask_user: { icon: 'help', label: () => 'Asking you a question' },
  create_watch: { icon: 'eye', label: (i) => `Setting up a watch: ${s(i['title'])}` },
  list_watches: { icon: 'list', label: () => 'Looking at your watches' },
  cancel_watch: { icon: 'x', label: () => 'Cancelling a watch' },
  send_notification: { icon: 'bell', label: (i) => `Notifying you: ${s(i['title'])}` },
  open_in_browser: { icon: 'external', label: (i) => `Opening ${hostOf(s(i['url']))} in your browser` },
};

export function toolInfo(name: string, input: Input = {}): { icon: IconName; label: string } {
  const t = TOOLS[name];
  return t ? { icon: t.icon, label: t.label(input) } : { icon: 'sparkle', label: humanKey(name) };
}

const METRICS: Record<string, [string, string]> = {
  temperature_now: ['Temperature', '°C'],
  feels_like_now: ['Feels-like temperature', '°C'],
  forecast_min: ['Forecast low', '°C'],
  forecast_max: ['Forecast high', '°C'],
  rain_probability: ['Chance of rain', '%'],
};

/** "Temperature in Shimla < 25°C", or the yes/no question of a free-form condition. */
export function conditionText(c: WatchCondition | undefined): string {
  if (!c) return '';
  if (c.type === 'llm') return c.question;
  const [name, unit] = METRICS[c.metric] ?? [c.metric, ''];
  const day = c.day_offset ? (c.day_offset === 1 ? ' tomorrow' : ` in ${c.day_offset} days`) : '';
  return `${name}${day} in ${c.location} ${c.operator} ${c.threshold}${unit}`;
}
