// Open-Meteo client. Times are always requested in GMT: asked for Asia/Kolkata, the service
// returns the GMT readings with labels 30 minutes early (checked December 2026).

import { HOUR, addDays } from './solar.js';

const FIELDS = {
  temp: 'temperature_2m',
  humidity: 'relative_humidity_2m',
  cloud: 'cloud_cover',
  wind: 'wind_speed_10m',
  rain: 'precipitation',
  code: 'weather_code',
  sun: 'global_tilted_irradiance_instant',
  sunAvg: 'global_tilted_irradiance',
};
const PATHS = {
  forecast: ['api', '/v1/forecast'],
  archive: ['archive-api', '/v1/archive'],
  places: ['geocoding-api', '/v1/search'],
};
const KEEP_MS = { forecast: HOUR / 2, archive: 6 * HOUR, places: 24 * HOUR };
const MAX_CACHED = 500;

export class WeatherError extends Error {}

export function createWeather({ fetch = globalThis.fetch, apiKey = '', now = Date.now } = {}) {
  const cache = new Map();

  async function load(kind, params) {
    const [host, path] = PATHS[kind];
    const url = new URL(`https://${apiKey ? 'customer-' : ''}${host}.open-meteo.com${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (apiKey) url.searchParams.set('apikey', apiKey);

    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new WeatherError('The weather service could not be reached. Check the internet connection and try again.');
    }
    if (response.status === 429) {
      throw new WeatherError('The weather service is busy. Try again in a minute.');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || !body || body.error) {
      console.error(`Open-Meteo ${kind} failed: ${response.status} ${body?.reason ?? ''}`);
      throw new WeatherError('The weather service could not answer this request.');
    }
    return body;
  }

  function get(kind, params) {
    const key = kind + JSON.stringify(params);
    const hit = cache.get(key);
    if (hit && hit.until > now()) return hit.body;
    const body = load(kind, params);
    cache.delete(key);
    cache.set(key, { body, until: now() + KEEP_MS[kind] });
    body.catch(() => cache.delete(key));
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
    return body;
  }

  /** Hourly readings covering the Indian days `from` to `to`. kind: 'archive' | 'forecast'. */
  async function readings(kind, { lat, lon, tilt }, from, to) {
    const { hourly } = await get(kind, {
      latitude: lat,
      longitude: lon,
      start_date: addDays(from, -1), // an Indian day starts at 18:30 GMT the day before
      end_date: to,
      hourly: Object.values(FIELDS).join(','),
      tilt,
      azimuth: 0, // south
      timezone: 'GMT',
      timeformat: 'unixtime',
    });
    return hourly.time.map((seconds, i) => {
      const reading = { ms: seconds * 1000 };
      for (const [field, name] of Object.entries(FIELDS)) reading[field] = hourly[name][i];
      return reading;
    });
  }

  async function places(name) {
    const body = await get('places', { name, count: 100, countryCode: 'IN', language: 'en' });
    return body.results ?? [];
  }

  return { readings, places };
}
