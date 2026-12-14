import { firstValueFrom } from 'rxjs';
import { AgentTool } from './tool.types';

interface GeocodingResponse {
  results?: Array<{
    name: string;
    latitude: number;
    longitude: number;
    admin1?: string;
    admin2?: string;
    country?: string;
  }>;
}

interface ForecastResponse {
  current?: {
    time: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    weather_code: number;
  };
  current_units?: {
    temperature_2m?: string;
    relative_humidity_2m?: string;
  };
}

const WMO_WEATHER_CODES: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Foggy',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  56: 'Light freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  66: 'Light freezing rain',
  67: 'Heavy freezing rain',
  71: 'Slight snowfall',
  73: 'Moderate snowfall',
  75: 'Heavy snowfall',
  77: 'Snow grains',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  85: 'Slight snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail',
};

export const getIndiaTemperatureTool: AgentTool<{ cityOrRegion: string }> = {
  name: 'getIndiaTemperature',
  description:
    'Get current temperature (°C), relative humidity, and weather condition for any Indian city, district, or state using live Open-Meteo APIs.',
  parameters: {
    type: 'OBJECT',
    properties: {
      cityOrRegion: {
        type: 'STRING',
        description: 'Name of an Indian city, district, or state (e.g. "Nagpur", "Mumbai", "Kerala").',
      },
    },
    required: ['cityOrRegion'],
  },
  statusLabel: (args) =>
    `Checking weather in ${args.cityOrRegion?.trim() || 'India'}...`,
  async execute(args, { http }) {
    const query = args.cityOrRegion?.trim();
    if (!query) {
      return {
        success: false,
        error: 'Please provide an Indian city, district, or state name.',
      };
    }

    const geocodeUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      query
    )}&count=1&countryCode=IN`;

    const geocodeData = await firstValueFrom(http.get<GeocodingResponse>(geocodeUrl));
    const place = geocodeData.results?.[0];

    if (!place) {
      return {
        success: false,
        cityOrRegion: query,
        error: `No Indian location found matching "${query}". Try a nearby major city or district name.`,
      };
    }

    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,weather_code`;
    const forecast = await firstValueFrom(http.get<ForecastResponse>(forecastUrl));

    if (!forecast.current) {
      return {
        success: false,
        location: place.name,
        error: 'Weather forecast data was unavailable for this location.',
      };
    }

    const weatherCode = forecast.current.weather_code;
    const condition = WMO_WEATHER_CODES[weatherCode] ?? `Weather code ${weatherCode}`;

    return {
      success: true,
      location: place.name,
      stateOrRegion: place.admin1 ?? null,
      district: place.admin2 ?? null,
      country: place.country ?? 'India',
      latitude: place.latitude,
      longitude: place.longitude,
      temperatureCelsius: forecast.current.temperature_2m,
      humidityPercent: forecast.current.relative_humidity_2m,
      condition,
      weatherCode,
      observedAt: forecast.current.time,
    };
  },
};
