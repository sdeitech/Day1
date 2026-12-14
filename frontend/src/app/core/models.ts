// Mirrors the C# models in backend/TravelAgent.Api/Models/TravelModels.cs

export type WeatherPreference = 'any' | 'warm' | 'beach' | 'mild' | 'cool' | 'snow';

export interface TripRequest {
  originCode: string;
  departureDate: string; // yyyy-MM-dd
  returnDate: string;
  travelers: number;
  totalBudget: number;
  weather: WeatherPreference;
  minTempC?: number | null;
  maxTempC?: number | null;
  includeInternational: boolean;
  maxResults: number;
}

export interface Origin { code: string; city: string; latitude: number; longitude: number; }

export interface DestinationSummary {
  code: string; city: string; country: string; isDomestic: boolean; tags: string[];
}

export interface Meta {
  origins: Origin[];
  destinations: DestinationSummary[];
  weatherPreferences: WeatherPreference[];
  aiEnabled: boolean;
}

export interface WeatherSummary {
  source: string; avgHighC: number; avgLowC: number; rainRisk: number; conditions: string;
}

export interface FlightOption {
  airline: string; flightNumber: string; from: string; to: string;
  departure: string; arrival: string; durationMinutes: number;
  stops: number; via?: string | null; pricePerPerson: number; cabin: string; tag?: string | null;
}

export interface HotelOption {
  id: string; name: string; area: string; stars: number; rating: number;
  pricePerNight: number; nights: number; rooms: number; totalPrice: number;
  amenities: string[]; tag?: string | null;
}

export interface CostBreakdown {
  flights: number; hotel: number; dailyExpenses: number; total: number; budget: number; remaining: number;
}

export interface ScoreBreakdown { weather: number; budget: number; value: number; total: number; }

export interface DestinationRecommendation {
  code: string; city: string; country: string; isDomestic: boolean; tags: string[]; description: string;
  score: ScoreBreakdown; weather: WeatherSummary; cost: CostBreakdown; withinBudget: boolean;
  reasons: string[]; outboundFlights: FlightOption[]; returnFlights: FlightOption[]; hotels: HotelOption[];
}

export interface RecommendationResponse {
  request: TripRequest; nights: number; recommendations: DestinationRecommendation[]; note: string;
}

export interface ChatMessage { role: 'user' | 'assistant'; content: string; }

export interface ChatResponse {
  reply: string; toolsUsed: string[]; recommendations?: RecommendationResponse | null; aiEnabled: boolean;
}

/** A chat turn as shown in the UI (may carry result cards). */
export interface ChatTurn extends ChatMessage {
  recommendations?: RecommendationResponse | null;
  toolsUsed?: string[];
  error?: boolean;
}
