import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { estimate, hourlyCsv, monthlyUnits, pastYear } from './lib/estimate.js';
import { STATES, findPlaces } from './lib/places.js';
import { addDays, istDate } from './lib/solar.js';
import { WeatherError, createWeather } from './lib/weather.js';

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/charts.js': ['charts.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manrope.woff2': ['manrope.woff2', 'font/woff2'],
  '/logo.png': ['logo.png', 'image/png'],
  '/icon.png': ['icon.png', 'image/png'],
};
const FIRST_DATE = '2000-01-01';
const DAYS_AHEAD = 5 * 365;

class InputError extends Error {}

function number(query, name, label, min, max) {
  const text = query.get(name);
  const value = Number(text);
  if (!text?.trim() || !Number.isFinite(value) || value < min || value > max) {
    throw new InputError(`${label} must be between ${min} and ${max}.`);
  }
  return value;
}

function readPlant(query) {
  if (!query.get('lat') || !query.get('lon')) throw new InputError('Choose a city from the list.');
  const lat = number(query, 'lat', 'Latitude', 6, 38);
  const lon = number(query, 'lon', 'Longitude', 68, 98);
  const panels = number(query, 'panels', 'Number of panels', 1, 1_000_000);
  if (!Number.isInteger(panels)) throw new InputError('Number of panels must be a whole number.');
  const watt = number(query, 'watt', 'Watts per panel', 10, 1000);
  const tilt = query.get('tilt') ? number(query, 'tilt', 'Tilt', 0, 90) : Math.round(lat);
  return { lat, lon, tilt, kwp: (panels * watt) / 1000 };
}

function readWhen(query, nowMs) {
  const date = query.get('date') ?? '';
  const time = query.get('time') ?? '';
  const parsed = new Date(`${date}T00:00:00Z`);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(date)
    && !Number.isNaN(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === date;
  if (!real) throw new InputError('Choose a valid date.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new InputError('Choose a valid time.');
  const last = addDays(istDate(nowMs), DAYS_AHEAD);
  if (date < FIRST_DATE || date > last) {
    throw new InputError(`Choose a date between ${FIRST_DATE} and ${last}.`);
  }
  return { date, time };
}

export function createApp({ weather, now = Date.now }) {
  async function answer(path, query) {
    if (path === '/api/states') return { json: STATES };
    if (path === '/api/places') {
      const typed = (query.get('q') ?? '').slice(0, 80);
      return { json: await findPlaces(weather, typed, query.get('state') ?? '') };
    }
    if (path === '/api/estimate') {
      const { date, time } = readWhen(query, now());
      const result = await estimate(weather, readPlant(query), date, time, now());
      if (!result) throw new WeatherError('There is no weather record for this place on this date.');
      return { json: result };
    }
    if (path === '/api/history') {
      const plant = readPlant(query);
      return { json: monthlyUnits(await pastYear(weather, plant, now()), plant.kwp, now()) };
    }
    if (path === '/api/history.csv') {
      const plant = readPlant(query);
      return { csv: hourlyCsv(await pastYear(weather, plant, now()), plant.kwp, now()) };
    }
    return null;
  }

  return createServer(async (request, response) => {
    const send = (status, type, body, headers = {}) => {
      response.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', ...headers });
      response.end(body);
    };
    const sendJson = (status, body) => send(status, 'application/json; charset=utf-8', JSON.stringify(body));
    try {
      if (request.method !== 'GET') return sendJson(405, { error: 'Only GET is supported.' });
      const url = new URL(request.url, 'http://localhost');
      const file = FILES[url.pathname];
      if (file) return send(200, file[1], await readFile(new URL(`./public/${file[0]}`, import.meta.url)));
      const result = await answer(url.pathname, url.searchParams);
      if (!result) return sendJson(404, { error: 'Not found.' });
      if (result.csv) {
        return send(200, 'text/csv; charset=utf-8', result.csv, {
          'content-disposition': 'attachment; filename="weather-past-year.csv"',
        });
      }
      return sendJson(200, result.json);
    } catch (error) {
      if (error instanceof InputError) return sendJson(400, { error: error.message });
      if (error instanceof WeatherError) return sendJson(502, { error: error.message });
      console.error(error);
      return sendJson(500, { error: 'Something went wrong.' });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.loadEnvFile(fileURLToPath(new URL('.env', import.meta.url)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error; // the file is optional
  }
  const port = Number(process.env.PORT ?? 4780);
  const weather = createWeather({
    apiKey: process.env.OPEN_METEO_API_KEY,
    visualCrossingKey: process.env.VISUAL_CROSSING_API_KEY,
  });
  createApp({ weather }).listen(port, '127.0.0.1', () => console.log(`Open http://localhost:${port}`));
}
