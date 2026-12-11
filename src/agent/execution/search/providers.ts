/**
 * Web search backends.
 *
 * Pluggable like the model layer: the tool above does not care which engine
 * answers, and a missing key degrades to the curated directory rather than
 * crashing the turn.
 *
 *   tavily      1,000 free credits/month, no card. Built for agents. RECOMMENDED.
 *   duckduckgo  no key at all, but DuckDuckGo actively blocks scrapers — it
 *               fails with an "anomaly" error from most servers. Best effort only.
 *   none        no search; the agent falls back to the hand-checked directory.
 */

import { SEARCH_MAX_RESULTS } from "../../../config.js";

export type SearchProvider = "tavily" | "duckduckgo" | "none";

export type SearchHit = { title: string; url: string; snippet: string };

export type SearchOutcome =
  | { ok: true; provider: SearchProvider; hits: SearchHit[] }
  | { ok: false; provider: SearchProvider; reason: string };

export function resolveSearchProvider(): SearchProvider {
  const explicit = process.env.SEARCH_PROVIDER?.trim().toLowerCase();
  if (explicit === "tavily" || explicit === "duckduckgo" || explicit === "none") return explicit;
  if (process.env.TAVILY_API_KEY) return "tavily";
  return "none";
}

/**
 * Flatten anything that came off the public internet into a short, single-line
 * string. Strips control characters, collapses whitespace, and caps length.
 *
 * This is a token-cost measure AND a safety one: the less attacker-controlled
 * text reaches the model, the smaller the prompt-injection surface.
 */
export function sanitize(text: unknown, max = 400): string {
  return String(text ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

async function searchTavily(query: string, maxResults: number): Promise<SearchOutcome> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return { ok: false, provider: "tavily", reason: "TAVILY_API_KEY is not set." };

  let response: Response;
  try {
    response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        query,
        max_results: maxResults,
        search_depth: "basic", // 1 credit; "advanced" costs 2
        topic: "general",
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return {
      ok: false,
      provider: "tavily",
      reason: `Network error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!response.ok) {
    const reason =
      response.status === 401
        ? "Tavily rejected the API key (401). Check TAVILY_API_KEY."
        : response.status === 432 || response.status === 433
          ? `Tavily quota exhausted (${response.status}). Free tier is 1,000 credits/month.`
          : response.status === 429
            ? "Tavily rate limit (429). Try again shortly."
            : `Tavily returned ${response.status}.`;
    return { ok: false, provider: "tavily", reason };
  }

  const body = (await response.json()) as { results?: unknown[] };
  const hits = (body.results ?? []).map((raw) => {
    const item = raw as Record<string, unknown>;
    return {
      title: sanitize(item["title"], 150),
      url: sanitize(item["url"], 300),
      snippet: sanitize(item["content"], 400),
    };
  });
  return { ok: true, provider: "tavily", hits };
}

async function searchDuckDuckGo(query: string, maxResults: number): Promise<SearchOutcome> {
  try {
    const ddg = await import("duck-duck-scrape");
    const result = await ddg.search(query, { safeSearch: ddg.SafeSearchType.MODERATE });
    if (result.noResults) return { ok: true, provider: "duckduckgo", hits: [] };
    const hits = (result.results ?? []).slice(0, maxResults).map((item) => ({
      title: sanitize(item.title, 150),
      url: sanitize(item.url, 300),
      snippet: sanitize(item.description, 400),
    }));
    return { ok: true, provider: "duckduckgo", hits };
  } catch (error) {
    return {
      ok: false,
      provider: "duckduckgo",
      reason:
        `DuckDuckGo refused the request (${error instanceof Error ? error.message : String(error)}). ` +
        "It blocks automated traffic from most servers — set TAVILY_API_KEY for reliable search.",
    };
  }
}

export async function runSearch(
  query: string,
  maxResults: number = SEARCH_MAX_RESULTS,
): Promise<SearchOutcome> {
  const provider = resolveSearchProvider();
  switch (provider) {
    case "tavily":
      return searchTavily(query, maxResults);
    case "duckduckgo":
      return searchDuckDuckGo(query, maxResults);
    case "none":
      return {
        ok: false,
        provider: "none",
        reason:
          "Web search is not configured. Set TAVILY_API_KEY (1,000 free credits/month, " +
          "no card: https://app.tavily.com) or SEARCH_PROVIDER=duckduckgo.",
      };
  }
}
