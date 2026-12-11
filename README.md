# Smoked Today

Air pollution turned into cigarettes. A mobile-first static site that shows how many cigarettes' worth of PM2.5 you've breathed today in your city. The number ticks up live through the day. There's also a globe of the smog season since 1 October, and share images made for WhatsApp and X.

**How the number works:** Berkeley Earth's rule of thumb is that breathing 22 µg/m³ of PM2.5 for 24 hours ≈ smoking one cigarette. So cigarettes for a day = that day's 24-hour average PM2.5 ÷ 22. All numbers are model estimates (CAMS via Open-Meteo), not measurements. See `/methodology/` on the site for the caveats.

## How it fits together

There is no backend. Visitors' browsers load only static files and never call a data API.

```
GitHub Actions (daily, 22:20 UTC)
  scripts/daily.ts     fetch hourly PM2.5 for ~1,031 cities from Open-Meteo
                       → appends to data/history.csv (committed)
                       → .cache/latest.json (today + tomorrow hourly; carried between runs by actions/cache)
  npm run build
    scripts/generate.ts  → public/data/summary.json, city/<id>.json, season.bin
    vite build           → dist/ (main bundle + lazy globe chunk)
    scripts/og.ts        → dist/og/<date>/<id>.png (1200×630 previews), og-default.png
    scripts/pages.ts     → dist/<id>.html per city, 404.html, sitemap.xml
  deploy dist/ to GitHub Pages
```

| Path | What it is |
|---|---|
| `data/cities.json` | 1,031 cities from GeoNames: Indian cities ≥ 100k people plus world cities ≥ 1M. Built once with `scripts/build-cities.ts`. |
| `data/history.csv` | `date,city_id,avg_pm25`: one row per city per local day since 1 Oct. The only data file in git. |
| `src/` | The site (Vite + TypeScript, no framework). `src/i18n/en.ts` holds every UI string. `src/globe/` is the lazy-loaded globe. |
| `scripts/` | The data job and build steps (Node ≥ 22.18, which runs `.ts` files directly). |
| `public/land.json`, `public/land-lo.json` | Natural Earth land outlines. The `-lo` file is a simplified one for phones (`npm run land-lo`). |
| `design-reference/` | The original globe mock-up. |

If a daily fetch fails, the workflow still builds and deploys from the last good data. The site then shows "Updated X ago" and a staleness note instead of breaking.

## Local development

Requires Node 22.18 or newer (Node 24 recommended).

```bash
npm install
npm run daily      # fetch today's hourly data for all cities (~2 min) → .cache/latest.json
npm run generate   # write public/data/* from history.csv + latest.json
npm run dev        # http://localhost:5173  (city pages: /delhi, /london, …)
```

`npm run dev` doesn't regenerate data, so rerun `npm run generate` after `npm run daily`. Without `.cache/latest.json` the site still works, but there's no live counter: the hero falls back to yesterday's number.

To try the full production build (city pages, preview images, sitemap):

```bash
SITE_URL=http://localhost:4173 npm run build   # ~2–3 min, mostly the 1,031 preview images
npx vite preview --port 4173
```

Useful variables:

| Variable | Used by | Meaning |
|---|---|---|
| `SITE_URL` | build | Public URL of the site, e.g. `https://smokedtoday.in` or `https://you.github.io/smoked-today`. Sets the base path and the absolute URLs that link previews need. |
| `CF_ANALYTICS_TOKEN` | build | Cloudflare Web Analytics site token. When set, the cookieless beacon is added to every page. Set it as a repository variable for the deploy. |
| `OPEN_METEO_API_KEY` | daily, backfill | Optional paid key. When set, requests go to `customer-air-quality-api.open-meteo.com`. |
| `OPEN_METEO_HOST` | daily, backfill | Override the API host (e.g. if Open-Meteo gives you a different customer host). |
| `OG_LIMIT` | og | Only make preview images for the N largest cities; the rest use `og-default.png`. Use this if builds get slow. |
| `OG_GLOW=0` | og | Drop the soft glow in preview images: ~36 KB instead of ~112 KB each. |

Type-check with `npm run typecheck`.

## The backfill (one-off)

`history.csv` needs daily averages since 1 October. The backfill fetches them in throttled batches. It stays under Open-Meteo's free limits (600 calls/min, 5,000/hour, 10,000/day). A long date range counts as several calls per city, so the full list is about 7,500 calls and takes roughly 70–80 minutes because of the hourly cap.

```bash
npm run backfill                                   # all cities, 1 Oct → yesterday
node scripts/backfill.ts --limit 20                # the 20 largest cities only
node scripts/backfill.ts --cities delhi,london --from 2026-11-01
```

It is resumable. Cities whose days are already in `history.csv` are skipped, and progress is saved after every batch, so you can stop it and run it again. Commit `data/history.csv` when it's done.

You can also run it on GitHub: **Actions → Daily data + deploy → Run workflow → tick "backfill"**. Running it locally is kinder to the API, because GitHub runners share IP addresses with other users.

The season resets on 1 October each year. On that date the site starts a new season automatically, and older rows stay in `history.csv`.

## Secrets

The free Open-Meteo tier needs no key, so nothing is required. If you buy an API subscription:

1. In the repo, go to **Settings → Secrets and variables → Actions → New repository secret**.
2. Name it `OPEN_METEO_API_KEY` and paste the key.

The key is only read by the data job on the runner. It is never written into the built site.

If you use a custom domain, also add a repository **variable** (not a secret) named `SITE_URL`, e.g. `https://smokedtoday.in`. Without it the workflow uses the GitHub Pages URL.

## Enabling GitHub Pages

1. Push the repo to GitHub (public, so Actions minutes are free).
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. **Settings → Actions → General → Workflow permissions:** "Read and write permissions". The workflow commits `data/history.csv`.
4. Optional custom domain: add it under Settings → Pages, set the `SITE_URL` variable (above), and turn on "Enforce HTTPS".
5. Trigger the first run manually (below).

City pages are built as `dist/delhi.html`, which GitHub Pages serves at `/delhi` without a redirect.

## Running it manually

**Actions → Daily data + deploy → Run workflow.** Options:

- **backfill:** run the resumable backfill first.
- **skip_fetch:** don't call the API; just rebuild and redeploy from committed data. Useful after a code change.

From the command line: `gh workflow run daily.yml` (add `-f skip_fetch=true` or `-f backfill=true`).

### Schedule

The cron is `20 22 * * *` (22:20 UTC = 03:50 IST). The CAMS global model runs at 00Z and 12Z, and the 12Z run usually reaches Open-Meteo around 21:40 UTC. Running at 22:20 means India's previous day is complete and the forecast is fresh for Indian mornings. To refresh every 12 hours, uncomment the `20 10 * * *` line in `.github/workflows/daily.yml`; it picks up the 00Z run.

GitHub turns off scheduled workflows after 60 days with no repository activity. The daily `history.csv` commit counts as activity. Each scheduled run also re-enables the workflow through the API, which resets that timer.

## Switching hosting to Cloudflare Pages

The site is plain static files in `dist/`, so any static host works. To use Cloudflare Pages while keeping the GitHub Actions data job:

1. In Cloudflare, go to **Workers & Pages → Create → Pages → Direct Upload**, create a project (e.g. `smoked-today`), and note the name.
2. Create an API token with the **Cloudflare Pages: Edit** permission. Add repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Set the `SITE_URL` variable to the Pages URL or your custom domain.
3. In `.github/workflows/daily.yml`, replace the `actions/configure-pages`, `upload-pages-artifact` and `deploy` job with:

   ```yaml
         - name: Build site
           run: npm run build
           env:
             SITE_URL: ${{ vars.SITE_URL }}
         - name: Deploy to Cloudflare Pages
           uses: cloudflare/wrangler-action@v3
           with:
             apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
             accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
             command: pages deploy dist --project-name=smoked-today --branch=main
   ```

   You can then remove the `pages: write` and `id-token: write` permissions.

Cloudflare serves `dist/delhi.html` at `/delhi` as well, and `404.html` is picked up automatically. Don't use Cloudflare's Git integration to build the site: the build needs the `.cache/latest.json` that only the Actions workflow has.

## Adding Hindi (or another language)

1. Copy `src/i18n/en.ts` to `src/i18n/hi.ts` and translate the values. Keep the `{placeholders}`; plurals are `[one, other]`.
2. Register it in `src/i18n/index.ts` (the `langs` map and `lang`).
3. The static HTML is filled from the same strings at build time (`{{t:key}}` tokens). The methodology page is long prose, so translate `methodology/index.html` into its own page.

## Credits and licences

- Air-quality data: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Generated using Copernicus Atmosphere Monitoring Service information (CAMS global and European forecasts).
- Cities: [GeoNames](https://www.geonames.org/) (CC BY 4.0).
- Map: [Natural Earth](https://www.naturalearthdata.com/) (public domain).
- Cigarette equivalence: [Berkeley Earth](https://berkeleyearth.org/air-pollution-and-cigarette-equivalence/).
- Fonts: Big Shoulders Display and Public Sans (SIL OFL), self-hosted.

The project is non-commercial, with no ads, no tracking and no affiliate links, which keeps it within Open-Meteo's free-tier terms.
