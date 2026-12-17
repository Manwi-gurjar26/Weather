// Answers "what will the weather be, and how much electricity will these panels make".

import {
  HALF_HOURS, addDays, dayProfile, dayReadings, istDate, istMs, istTime,
  pastYears, power, sameDayIn, spread, unitsOf, weatherAt,
} from './solar.js';
import { WeatherError } from './weather.js';

const FORECAST_DAYS = 15; // the furthest day ahead Open-Meteo forecasts
const USUAL_YEARS = 5;
const USUAL_REACH = 3; // days either side of the date, so 7 days from each year

const WEATHER_CODES = {
  0: 'Clear sky', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail',
};
const usualSky = (cloud) =>
  cloud < 25 ? 'Usually clear' : cloud < 60 ? 'Usually partly cloudy' : 'Usually cloudy';

/** Which source can answer for this date. The forecast limit is counted in GMT days. */
export function modeFor(date, nowMs) {
  if (date < istDate(nowMs)) return 'recorded';
  const lastForecast = addDays(new Date(nowMs).toISOString().slice(0, 10), FORECAST_DAYS);
  return date <= lastForecast ? 'forecast' : 'estimate';
}

async function usualWeather(weather, plant, date, time, today) {
  const years = pastYears(date, today, USUAL_REACH, USUAL_YEARS);
  const perYear = await Promise.all(years.map(async (year) => {
    const middle = sameDayIn(date, year);
    const readings = await weather.readings(
      'archive', plant, addDays(middle, -USUAL_REACH), addDays(middle, USUAL_REACH));
    const days = [];
    for (let n = -USUAL_REACH; n <= USUAL_REACH; n++) {
      const day = addDays(middle, n);
      const hours = dayReadings(readings, day);
      const profile = dayProfile(readings, day, plant.kwp);
      const now = weatherAt(readings, istMs(day, time));
      if (hours && profile && now) {
        days.push({
          now,
          profile,
          units: unitsOf(hours, plant.kwp),
          rain: hours.reduce((sum, r) => sum + (r.rain ?? 0), 0),
        });
      }
    }
    return days;
  }));
  const days = perYear.flat();
  if (!days.length) return null;
  const across = (pick) => spread(days.map(pick));
  return {
    fromYear: Math.min(...years),
    toYear: Math.max(...years),
    days: days.length,
    rainyDays: days.filter((d) => d.rain >= 1).length,
    kw: across((d) => power(plant.kwp, d.now.sun)),
    units: across((d) => d.units),
    temp: across((d) => d.now.temp),
    cloud: across((d) => d.now.cloud),
    humidity: across((d) => d.now.humidity),
    wind: across((d) => d.now.wind),
    profile: HALF_HOURS.map((_, i) => across((d) => d.profile[i])),
  };
}

/** One day's weather and output from these readings, or null when they have gaps that day. */
function dayFrom(source, readings, plant, date, time) {
  const hours = dayReadings(readings, date);
  const profile = dayProfile(readings, date, plant.kwp);
  const now = weatherAt(readings, istMs(date, time));
  if (!hours || !profile || !now) return null;
  return {
    source,
    now: { ...now, kw: power(plant.kwp, now.sun), text: now.text ?? WEATHER_CODES[now.code] ?? 'Unknown' },
    units: unitsOf(hours, plant.kwp),
    profile,
  };
}

/** Visual Crossing's answer for the day; Open-Meteo's when that fails or has gaps. */
async function dayWeather(weather, plant, date, time, today) {
  const main = await weather.singleDay(plant, date).catch((error) => {
    if (error instanceof WeatherError) return [];
    throw error;
  });
  const found = dayFrom('Visual Crossing', main, plant, date, time);
  if (found) return found;
  const openMeteo = async (kind) =>
    dayFrom('Open-Meteo', await weather.readings(kind, plant, date, date), plant, date, time);
  if (date >= today) return openMeteo('forecast');
  // The archive can run a few days late; the forecast service keeps recent days too.
  return (await openMeteo('archive')) ?? (date < addDays(today, -30) ? null : openMeteo('forecast'));
}

export async function estimate(weather, plant, date, time, nowMs = Date.now()) {
  const today = istDate(nowMs);
  let mode = modeFor(date, nowMs);

  const dayPromise = mode === 'estimate' ? null : dayWeather(weather, plant, date, time, today);
  const usualPromise = usualWeather(weather, plant, date, time, today).catch((error) => {
    if (mode === 'estimate') throw error;
    return null; // here the past years are only a comparison
  });
  const [day, usual] = await Promise.all([dayPromise, usualPromise]);

  if (!day && (mode === 'recorded' || !usual)) return null;
  if (!day) mode = 'estimate';

  const now = day?.now ?? {
    kw: usual.kw.mean,
    temp: usual.temp.mean,
    cloud: usual.cloud.mean,
    humidity: usual.humidity.mean,
    wind: usual.wind.mean,
    rain: null,
    text: usualSky(usual.cloud.mean),
  };
  return {
    mode,
    source: day?.source ?? 'Open-Meteo',
    date,
    time,
    kwp: plant.kwp,
    tilt: plant.tilt,
    now,
    units: day?.units ?? usual.units.mean,
    usual: usual && {
      fromYear: usual.fromYear,
      toYear: usual.toYear,
      days: usual.days,
      rainyDays: usual.rainyDays,
      kw: usual.kw,
      units: usual.units,
      temp: usual.temp,
    },
    profile: HALF_HOURS.map((t, i) => ({
      time: t,
      kw: day ? day.profile[i] : usual.profile[i].mean,
      low: usual?.profile[i].low ?? null,
      high: usual?.profile[i].high ?? null,
    })),
  };
}

const monthStart = (today, monthsBack) => {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - monthsBack, 1)).toISOString().slice(0, 10);
};

/** Recorded hours from the first of the month a year ago, up to yesterday. */
export async function pastYear(weather, plant, nowMs = Date.now()) {
  const today = istDate(nowMs);
  return weather.readings('archive', plant, monthStart(today, 12), addDays(today, -1));
}

/** The last 12 complete calendar months. */
export function monthlyUnits(readings, kwp, nowMs = Date.now()) {
  const today = istDate(nowMs);
  const months = [];
  for (let back = 12; back >= 1; back--) {
    const start = monthStart(today, back);
    const end = monthStart(today, back - 1);
    // Only this month's readings, with a day to spare on each side.
    const from = istMs(addDays(start, -1), '00:00');
    const to = istMs(addDays(end, 1), '00:00');
    const nearby = readings.filter((r) => r.ms >= from && r.ms <= to);
    let units = 0;
    let temps = 0;
    let days = 0;
    let missing = 0;
    for (let date = start; date < end; date = addDays(date, 1)) {
      const hours = dayReadings(nearby, date);
      if (hours) {
        units += unitsOf(hours, kwp);
        temps += hours.reduce((sum, r) => sum + r.temp, 0) / 24;
        days++;
      } else {
        missing++;
      }
    }
    months.push({
      month: start.slice(0, 7),
      days,
      missing,
      units: days ? units : null,
      temp: days ? temps / days : null,
    });
  }
  return months;
}

export function hourlyCsv(readings, kwp, nowMs = Date.now()) {
  const today = istDate(nowMs);
  const first = monthStart(today, 12);
  const rows = readings
    .filter((r) => istDate(r.ms) >= first && istDate(r.ms) < today && r.sun != null && r.sunAvg != null)
    .map((r) => [
      istDate(r.ms), istTime(r.ms), r.temp, r.humidity, r.cloud, r.wind, r.rain,
      Math.round(r.sun), power(kwp, r.sun).toFixed(3), power(kwp, r.sunAvg).toFixed(3),
    ].join(','));
  return [
    'date,time_ist,temperature_c,humidity_pct,cloud_pct,wind_kmh,rain_mm_past_hour,'
      + 'sun_on_panel_w_m2,power_kw,units_kwh_past_hour',
    ...rows,
  ].join('\r\n') + '\r\n';
}
