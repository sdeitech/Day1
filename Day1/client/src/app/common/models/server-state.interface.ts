/** Snapshot returned by GET /api/state. Mirrors the backend's data/ files. */
export type Provider = 'gemini' | 'openai' | 'anthropic';
export type Operator = '<' | '<=' | '>' | '>=';
export type WeatherMetric = 'temperature_now' | 'feels_like_now' | 'forecast_min' | 'forecast_max' | 'rain_probability';

export interface WeatherCondition {
  type: 'weather';
  location: string;
  metric: WeatherMetric;
  day_offset?: number;
  operator: Operator;
  threshold: number;
}

export interface LlmCondition {
  type: 'llm';
  question: string;
}

export type WatchStatus = 'active' | 'fired' | 'cancelled' | 'expired';

export interface Watch {
  id: string;
  title: string;
  condition: WeatherCondition | LlmCondition;
  action: string;
  context: string;
  check_every_minutes: number;
  repeat: boolean;
  status: WatchStatus;
  expires_at?: string;
  created_at: string;
  last_checked_at?: string;
  last_observation?: string;
  last_met?: boolean;
  fired_at?: string;
  result?: string;
}

export interface PendingApproval {
  id: string;
  tool: string;
  input: unknown;
  summary: string;
  created_at: string;
  watch_id?: string;
}

export interface MemoryItem {
  key: string;
  value: string;
  updatedAt: string;
}

export interface ActivityItem {
  time: string;
  text: string;
}

export interface WatcherStatus {
  running: boolean;
  owner?: string;
  mine: boolean;
}

export interface ServerState {
  bootId: string;
  provider: Provider;
  model: string;
  keyReady: boolean;
  phone: boolean;
  tickSeconds: number;
  watcher: WatcherStatus;
  watches: Watch[];
  approvals: PendingApproval[];
  memory: MemoryItem[];
  activity: ActivityItem[];
}

export interface ActionResult {
  ok: boolean;
  message: string;
}
