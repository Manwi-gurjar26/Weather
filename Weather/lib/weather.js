// Weather services: Visual Crossing for a single day, Open-Meteo for past years and city names.
// Times are always requested in GMT: asked for Indian time, both services return the GMT readings
// with labels 30 minutes off (checked December 2026).

import { HOUR, addDays, istDate } from './solar.js';
import { cleanHour, onPanel, panelHour } from './sun.js';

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
const TIMELINE = 'https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline';
const TIMELINE_FIELDS =
  'datetimeEpoch,temp,humidity,cloudcover,windspeed,precip,conditions,solarradiation,source';
// From this many days ahead, Visual Crossing's hourly sun runs over half an hour late and goes on
// after sunset (checked December 2026). Its total for the day is sound.
const LATE_SUN_DAYS = 3;
const MOST_SUN = 0.9; // of the clean-air light; more than this is an error in the reading
const MAX_CACHED = 500;

export class WeatherError extends Error {}

/** Visual Crossing hours, with sun on flat ground, as readings with sun on the panel. */
function panelReadings(hours, plant, nowMs) {
  const list = hours.map((hour) => {
    const ms = hour.datetimeEpoch * 1000;
    const real = hour.source === 'obs' || hour.source === 'fcst'; // not its long-term averages
    return {
      hour,
      ms,
      date: istDate(ms - HOUR / 2),
      clean: cleanHour(ms, plant),
      ground: real ? hour.solarradiation : null,
    };
  });

  const lateFrom = addDays(istDate(nowMs), LATE_SUN_DAYS);
  const shareOf = (item) => {
    if (item.ground == null) return null;
    if (item.date < lateFrom) return item.clean ? Math.min(MOST_SUN, item.ground / item.clean) : 0;
    const day = list.filter((other) => other.date === item.date);
    const sum = (field) => day.reduce((total, other) => total + (other[field] ?? 0), 0);
    return Math.min(MOST_SUN, sum('ground') / sum('clean'));
  };
  const shares = list.map(shareOf);

  return list.map(({ hour, ms, clean }, i) => {
    // At the instant between two hours: their average, or the sunlit one at sunrise and sunset.
    const beside = [i, i + 1].filter((n) => list[n]?.clean && shares[n] != null).map((n) => shares[n]);
    const atInstant = beside.reduce((a, b) => a + b, 0) / (beside.length || 1);
    const known = shares[i] != null;
    return {
      ms,
      temp: hour.temp,
      humidity: hour.humidity,
      cloud: hour.cloudcover,
      wind: hour.windspeed,
      rain: hour.precip,
      text: hour.conditions,
      sun: known ? onPanel(ms, plant, atInstant) : null,
      sunAvg: known ? (clean ? panelHour(ms, plant, shares[i]) : 0) : null,
    };
  });
}

export function createWeather({
  fetch = globalThis.fetch, apiKey = '', visualCrossingKey = '', now = Date.now,
} = {}) {
  const cache = new Map();

  async function load(name, url, timeout) {
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    } catch {
      throw new WeatherError('The weather service could not be reached. Check the internet connection and try again.');
    }
    if (response.status === 429) {
      throw new WeatherError('The weather service is busy. Try again in a minute.');
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || !body || body.error) {
      console.error(`${name} failed: ${response.status} ${body?.reason ?? ''}`);
      throw new WeatherError('The weather service could not answer this request.');
    }
    return body;
  }

  function remember(name, url, keepMs, timeout = 30_000) {
    const key = url.href;
    const hit = cache.get(key);
    if (hit && hit.until > now()) return hit.body;
    const body = load(name, url, timeout);
    cache.delete(key);
    cache.set(key, { body, until: now() + keepMs });
    body.catch(() => cache.delete(key));
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
    return body;
  }

  function get(kind, params) {
    const [host, path] = PATHS[kind];
    const url = new URL(`https://${apiKey ? 'customer-' : ''}${host}.open-meteo.com${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (apiKey) url.searchParams.set('apikey', apiKey);
    return remember(`Open-Meteo ${kind}`, url, KEEP_MS[kind]);
  }

  /** Visual Crossing's hourly readings covering one Indian day, recorded or forecast. */
  async function singleDay(plant, date) {
    const url = new URL(`${TIMELINE}/${plant.lat},${plant.lon}/${addDays(date, -1)}/${date}`);
    url.search = new URLSearchParams({
      unitGroup: 'metric', include: 'hours', elements: TIMELINE_FIELDS, timezone: 'Z',
      ...(visualCrossingKey && { key: visualCrossingKey }),
    });
    const keepMs = date < istDate(now()) ? KEEP_MS.archive : KEEP_MS.forecast;
    const { days = [] } = await remember('Visual Crossing', url, keepMs, 15_000);
    return panelReadings(days.flatMap((day) => day.hours ?? []), plant, now());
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

  return { readings, singleDay, places };
}
