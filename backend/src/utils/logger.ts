// A tiny structured logger: one JSON object per line, easy to read and search.
// Never pass API keys or full prompts to it.
type Level = "info" | "warn" | "error";

export function log(level: Level, message: string, data: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...data });
  (level === "error" ? console.error : console.log)(line);
}
