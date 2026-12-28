import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { AgentTool } from './agent-tool';
import { findIndianRegion, normalizePlaceName } from './india-states';

export const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

interface GeoPlace {
  name: string;
  latitude: number;
  longitude: number;
  country_code?: string;
  admin1?: string;
  admin2?: string;
}
interface GeoResponse {
  results?: GeoPlace[];
}
interface ForecastResponse {
  current?: { time: string; temperature_2m: number; relative_humidity_2m: number; weather_code: number };
}

export interface WeatherArgs {
  cityOrRegion: string;
}

/** WMO weather interpretation codes → text. */
const WEATHER_CODES: Record<number, string> = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
  56: 'Light freezing drizzle', 57: 'Dense freezing drizzle',
  61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
  66: 'Light freezing rain', 67: 'Heavy freezing rain',
  71: 'Slight snowfall', 73: 'Moderate snowfall', 75: 'Heavy snowfall', 77: 'Snow grains',
  80: 'Slight rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers',
  85: 'Slight snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
};

export function describeWeatherCode(code: number): string {
  return WEATHER_CODES[code] ?? `Unknown (code ${code})`;
}

export function getIndiaTemperatureTool(): AgentTool<WeatherArgs> {
  const http = inject(HttpClient);
  const TIMEOUT_MS = 10_000;

  const geocode = async (name: string): Promise<GeoPlace | undefined> => {
    const res = await firstValueFrom(
      http
        .get<GeoResponse>(GEOCODING_URL, { params: { name, count: 1, countryCode: 'IN', language: 'en', format: 'json' } })
        .pipe(timeout(TIMEOUT_MS)),
    );
    return res.results?.find((p) => !p.country_code || p.country_code === 'IN');
  };

  return {
    name: 'getIndiaTemperature',
    description:
      'Get the CURRENT live temperature (°C), relative humidity (%) and weather condition for a city, town, district or state in India. ' +
      'Pass just the place name (e.g. "Nagpur", "Kerala"). Call once per place.',
    parameters: {
      type: 'object',
      properties: {
        cityOrRegion: {
          type: 'string',
          description: 'Indian city, district or state name, e.g. "Nagpur"',
          maxLength: 80,
          pattern: "^[\\p{L}\\p{M} .,'()-]+$",
        },
      },
      required: ['cityOrRegion'],
    },
    statusMessage: ({ cityOrRegion }) => `Checking weather in ${cityOrRegion}…`,

    async execute({ cityOrRegion }) {
      let place: GeoPlace | undefined;
      let note: string | undefined;

      const region = findIndianRegion(cityOrRegion);
      if (region) {
        // States/UTs: use the capital's fixed coordinates (geocoder can't resolve states).
        place = { name: region.city, latitude: region.latitude, longitude: region.longitude, admin1: region.state };
        note = `${region.state} is a state/UT; reporting weather for its capital/main city, ${region.city}.`;
      } else {
        // Geocoding API matches single names best: "Nagpur, Maharashtra" → retry with "Nagpur".
        place = await geocode(cityOrRegion);
        if (!place && cityOrRegion.includes(',')) place = await geocode(cityOrRegion.split(',')[0].trim());
        if (!place) {
          return { found: false, message: `Could not find "${cityOrRegion}" in India. Ask the user to check the spelling or name a nearby city.` };
        }
        // Guardrail against fuzzy geocoder matches (e.g. "Panaji" → "Panāji Muwara, Gujarat").
        const q = normalizePlaceName(cityOrRegion.split(',')[0]);
        const got = normalizePlaceName(place.name);
        if (!got.startsWith(q) && !q.startsWith(got)) {
          note = `Approximate match: closest place found is "${place.name}, ${place.admin1 ?? 'India'}". Tell the user and ask them to confirm.`;
        }
      }

      const wx = await firstValueFrom(
        http
          .get<ForecastResponse>(FORECAST_URL, {
            params: {
              latitude: place.latitude,
              longitude: place.longitude,
              current: 'temperature_2m,relative_humidity_2m,weather_code',
              timezone: 'Asia/Kolkata',
            },
          })
          .pipe(timeout(TIMEOUT_MS)),
      );
      if (!wx.current) return { found: false, message: 'Weather service returned no current data.' };

      return {
        found: true,
        location: place.name,
        district: place.admin2,
        state: place.admin1,
        latitude: place.latitude,
        longitude: place.longitude,
        temperatureC: wx.current.temperature_2m,
        humidityPercent: wx.current.relative_humidity_2m,
        condition: describeWeatherCode(wx.current.weather_code),
        observedAtIST: wx.current.time,
        source: 'Open-Meteo',
        ...(note ? { note } : {}),
      };
    },
  };
}
