/**
 * Indian states / UTs → representative city (capital) with fixed coordinates.
 * Open-Meteo's geocoder matches populated places, not states ("Kerala" → a village
 * in Tamil Nadu), so state-level queries are resolved here instead.
 */
export interface RegionPoint {
  state: string;
  city: string;
  latitude: number;
  longitude: number;
}

const p = (state: string, city: string, latitude: number, longitude: number): RegionPoint => ({ state, city, latitude, longitude });

const REGIONS: RegionPoint[] = [
  p('Andhra Pradesh', 'Vijayawada', 16.5062, 80.648),
  p('Arunachal Pradesh', 'Itanagar', 27.0844, 93.6053),
  p('Assam', 'Guwahati', 26.1445, 91.7362),
  p('Bihar', 'Patna', 25.5941, 85.1376),
  p('Chhattisgarh', 'Raipur', 21.2514, 81.6296),
  p('Goa', 'Panaji', 15.4909, 73.8278),
  p('Gujarat', 'Gandhinagar', 23.2156, 72.6369),
  p('Haryana', 'Chandigarh', 30.7333, 76.7794),
  p('Himachal Pradesh', 'Shimla', 31.1048, 77.1734),
  p('Jharkhand', 'Ranchi', 23.3441, 85.3096),
  p('Karnataka', 'Bengaluru', 12.9716, 77.5946),
  p('Kerala', 'Thiruvananthapuram', 8.5241, 76.9366),
  p('Madhya Pradesh', 'Bhopal', 23.2599, 77.4126),
  p('Maharashtra', 'Mumbai', 19.076, 72.8777),
  p('Manipur', 'Imphal', 24.817, 93.9368),
  p('Meghalaya', 'Shillong', 25.5788, 91.8933),
  p('Mizoram', 'Aizawl', 23.7271, 92.7176),
  p('Nagaland', 'Kohima', 25.6751, 94.1086),
  p('Odisha', 'Bhubaneswar', 20.2961, 85.8245),
  p('Punjab', 'Chandigarh', 30.7333, 76.7794),
  p('Rajasthan', 'Jaipur', 26.9124, 75.7873),
  p('Sikkim', 'Gangtok', 27.3389, 88.6065),
  p('Tamil Nadu', 'Chennai', 13.0827, 80.2707),
  p('Telangana', 'Hyderabad', 17.385, 78.4867),
  p('Tripura', 'Agartala', 23.8315, 91.2868),
  p('Uttar Pradesh', 'Lucknow', 26.8467, 80.9462),
  p('Uttarakhand', 'Dehradun', 30.3165, 78.0322),
  p('West Bengal', 'Kolkata', 22.5726, 88.3639),
  p('Andaman and Nicobar Islands', 'Port Blair', 11.6234, 92.7265),
  p('Dadra and Nagar Haveli and Daman and Diu', 'Daman', 20.3974, 72.8328),
  p('Jammu and Kashmir', 'Srinagar', 34.0837, 74.7973),
  p('Ladakh', 'Leh', 34.1526, 77.5771),
  p('Lakshadweep', 'Kavaratti', 10.5669, 72.642),
];

const ALIASES: Record<string, string> = {
  orissa: 'Odisha',
  jandk: 'Jammu and Kashmir',
  jammukashmir: 'Jammu and Kashmir',
  andaman: 'Andaman and Nicobar Islands',
  andamanandnicobar: 'Andaman and Nicobar Islands',
  up: 'Uttar Pradesh',
  mp: 'Madhya Pradesh',
  uttaranchal: 'Uttarakhand',
  bengal: 'West Bengal',
};

/** Lower-case, strip diacritics/punctuation/"state" suffix: "Tamil Nadu State" → "tamilnadu". */
export function normalizePlaceName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\b(state|union territory|ut)\b/g, '')
    .replace(/[^a-z]/g, '');
}

const BY_KEY = new Map(REGIONS.map((r) => [normalizePlaceName(r.state), r]));

export function findIndianRegion(query: string): RegionPoint | undefined {
  const key = normalizePlaceName(query);
  const alias = ALIASES[key];
  return BY_KEY.get(alias ? normalizePlaceName(alias) : key);
}
