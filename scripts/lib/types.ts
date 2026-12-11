export interface City {
  id: string; // URL slug, e.g. "delhi"
  name: string;
  region: string; // state / province
  country: string; // ISO 3166-1 alpha-2
  countryName: string;
  lat: number;
  lon: number;
  population: number;
  timezone: string; // IANA
}

/** One row of data/history.csv */
export interface DayRow {
  date: string; // YYYY-MM-DD, city-local
  id: string;
  pm: number; // 24-h mean PM2.5, µg/m³
}
