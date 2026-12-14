// Weather from Open-Meteo (free, open data, no API key).
import { z } from "zod";
import { defineTool } from "./types.js";
import type { WeatherCondition } from "../store.js";

type Place = { name: string; country: string; admin1?: string; latitude: number; longitude: number; timezone: string; population?: number };

export async function geocode(location: string): Promise<Place> {
  // Open-Meteo searches one name at a time: search the first part, use the rest ("India", "Himachal") to pick.
  const [name, ...rest] = location.split(",").map((s) => s.trim()).filter(Boolean);
  const hint = rest.join(" ").toLowerCase();
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name ?? location)}&count=10&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`geocoding failed: HTTP ${res.status}`);
  const data = (await res.json()) as { results?: Place[] };
  const results = data.results ?? [];
  if (results.length === 0) throw new Error(`could not find a place called "${location}"`);
  const has = (v?: string) => !!v && hint.includes(v.toLowerCase());
  // A state/region match beats a country match; among equals, the best-known (largest) place wins.
  // (Several towns share names: there's a Manali in Tamil Nadu as well as Himachal Pradesh.)
  const score = (r: Place) => (has(r.admin1) ? 2 : 0) + (has(r.country) ? 1 : 0);
  const ranked = [...results].sort((a, b) => score(b) - score(a) || (b.population ?? 0) - (a.population ?? 0));
  const best = ranked[0]!;
  if (hint && score(best) === 0) {
    const seen = results.slice(0, 5).map((r) => [r.name, r.admin1, r.country].filter(Boolean).join(", "));
    throw new Error(
      `no "${name}" found in "${rest.join(", ")}" (found: ${seen.join("; ")}). ` +
        `If "${name}" is a state or region, use a specific city or town in it.`,
    );
  }
  return best;
}

export type WeatherReport = {
  place: string;
  temperature_now: number;
  feels_like_now: number;
  humidity: number;
  wind_kmh: number;
  days: { date: string; min: number; max: number; rain_probability: number }[];
};

export async function getWeather(location: string): Promise<WeatherReport> {
  const p = await geocode(location);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=7`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`weather failed: HTTP ${res.status}`);
  const d = (await res.json()) as any;
  return {
    place: [p.name, p.admin1, p.country].filter(Boolean).join(", "),
    temperature_now: d.current.temperature_2m,
    feels_like_now: d.current.apparent_temperature,
    humidity: d.current.relative_humidity_2m,
    wind_kmh: d.current.wind_speed_10m,
    days: (d.daily.time as string[]).map((date, i) => ({
      date,
      min: d.daily.temperature_2m_min[i],
      max: d.daily.temperature_2m_max[i],
      rain_probability: d.daily.precipitation_probability_max[i] ?? 0,
    })),
  };
}

/** Read the number a weather condition looks at. Pure code: no AI tokens spent. */
export async function observeWeather(c: WeatherCondition): Promise<{ value: number; place: string }> {
  const w = await getWeather(c.location);
  const day = w.days[Math.min(Math.max(c.day_offset ?? 0, 0), w.days.length - 1)]!;
  const value = {
    temperature_now: w.temperature_now,
    feels_like_now: w.feels_like_now,
    forecast_min: day.min,
    forecast_max: day.max,
    rain_probability: day.rain_probability,
  }[c.metric];
  return { value, place: w.place };
}

export const weatherTool = defineTool({
  name: "get_weather",
  description:
    "Current weather and 7-day forecast (°C) for a place. Use 'City, State, Country' to avoid ambiguity, e.g. " +
    "'Manali, Himachal Pradesh, India'. Check the returned `place`: if it isn't the one the user means, retry with the state.",
  schema: z.object({ location: z.string().describe("City and country/region, e.g. 'Shimla, India'") }),
  async run({ location }) {
    return JSON.stringify(await getWeather(location));
  },
});
