// .cache/latest.json — newest hourly values per city (not committed; carried
// between workflow runs with actions/cache so a failed fetch keeps the last good data).
export const LATEST = new URL('../../.cache/latest.json', import.meta.url);

export interface Latest {
  fetchedAt: number; // unix seconds of the last successful fetch
  cities: Record<
    string,
    {
      t0: number; // unix seconds of local midnight that starts the series ("today" when fetched)
      pm: (number | null)[]; // hourly PM2.5 from t0, today + tomorrow
      at: number; // when this city was last fetched
    }
  >;
}
