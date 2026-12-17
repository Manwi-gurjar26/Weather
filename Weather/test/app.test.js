import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { estimate, hourlyCsv, modeFor, monthlyUnits, pastYear } from '../lib/estimate.js';
import { findPlaces } from '../lib/places.js';
import {
  HOUR, dayReadings, istDate, istMs, istTime, pastYears, power, sameDayIn, spread, weatherAt,
} from '../lib/solar.js';
import { cleanHour, onPanel, panelHour } from '../lib/sun.js';
import { WeatherError, createWeather } from '../lib/weather.js';
import { createApp } from '../server.js';

const NOW = Date.parse('2026-12-16T09:00:00Z');
const PLANT = { lat: 26.92, lon: 75.79, tilt: 27, kwp: 5.5 };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

// Fake sun: rises in a straight line to 1000 W/m² at 12:30 IST (07:00 GMT), zero 5 hours either side.
const sunAt = (ms) => Math.max(0, 1000 - Math.abs(((ms / HOUR) % 24) - 7) * 200);

// Fake Visual Crossing: sun on flat ground is `share` of the clean-air light, `late` hours late.
function timeline(url, { share, late = 0, dawn = 0, source = 'fcst' }) {
  const [from, to] = url.pathname.split('/').slice(-2);
  const hours = [];
  for (let t = Date.parse(from); t < Date.parse(to) + 24 * HOUR; t += HOUR) {
    hours.push({
      datetimeEpoch: t / 1000, temp: 21, humidity: 40, cloudcover: 10, windspeed: 5, precip: 0,
      conditions: 'Partially cloudy', source,
      solarradiation: Math.max(share * cleanHour(t - late * HOUR, PLANT), istTime(t) === '07:30' ? dawn : 0),
    });
  }
  return Response.json({ days: [{ hours }] });
}

// Without `crossing`, Visual Crossing is over its limit and Open-Meteo answers.
function fakeFetch({ calls = [], gap = null, crossing = null } = {}) {
  return async (url) => {
    if (url.host === 'weather.visualcrossing.com') {
      return crossing ? timeline(url, crossing) : new Response('limit', { status: 429 });
    }
    calls.push(url);
    const q = url.searchParams;
    const times = [];
    const end = Date.parse(q.get('end_date')) + 24 * HOUR;
    for (let t = Date.parse(q.get('start_date')); t < end; t += HOUR) times.push(t);
    const value = (field, t) => {
      if (gap && url.pathname.endsWith(gap)) return null;
      if (field === 'global_tilted_irradiance_instant') return sunAt(t);
      if (field === 'global_tilted_irradiance') return (sunAt(t) + sunAt(t - HOUR)) / 2;
      if (field === 'weather_code') return 1;
      return field === 'precipitation' ? 0 : 20;
    };
    const hourly = { time: times.map((t) => t / 1000) };
    for (const field of q.get('hourly').split(',')) hourly[field] = times.map((t) => value(field, t));
    return Response.json({ hourly });
  };
}
const fake = (options) => createWeather({ fetch: fakeFetch(options), now: () => NOW });

test('Indian time is five and a half hours ahead of GMT', () => {
  assert.equal(new Date(istMs('2026-12-25', '12:00')).toISOString(), '2026-12-25T06:30:00.000Z');
  assert.equal(istDate(Date.parse('2026-12-24T18:30:00Z')), '2026-12-25');
  assert.equal(istTime(Date.parse('2026-12-25T07:00:00Z')), '12:30');
});

test('power is size × sun × 0.78', () => near(power(5.5, 1000), 4.29));

test('weather between two readings is interpolated, and gaps give null', () => {
  const base = { temp: 10, cloud: 0, humidity: 0, wind: 0, rain: 0, code: 0 };
  const readings = [{ ...base, ms: 0, sun: 100 }, { ...base, ms: HOUR, sun: 200, temp: 20, rain: 2 }];
  const middle = weatherAt(readings, HOUR / 2);
  assert.deepEqual([middle.sun, middle.temp, middle.rain], [150, 15, 2]);
  assert.equal(weatherAt(readings, 5 * HOUR), null);
  assert.equal(weatherAt([{ ...readings[0], sun: null }, readings[1]], 1), null);
});

test('spread, leap days and past years', () => {
  const { mean, low, high } = spread([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual([mean, low, high], [5, 1, 9]);
  assert.equal(sameDayIn('2028-02-29', 2027), '2027-02-28');
  assert.equal(sameDayIn('2028-02-29', 2024), '2024-02-29');
  assert.deepEqual(pastYears('2026-12-25', '2026-12-16', 3, 5), [2025, 2024, 2023, 2022, 2021]);
  // 15 December 2026 is over, but the days around it are not.
  assert.deepEqual(pastYears('2027-12-15', '2026-12-16', 3, 2), [2025, 2024]);
  assert.deepEqual(pastYears('2027-01-16', '2026-12-16', 3, 2), [2026, 2025]);
});

test('the source depends on how far away the date is', () => {
  assert.equal(modeFor('2026-12-15', NOW), 'recorded');
  assert.equal(modeFor('2026-12-16', NOW), 'forecast');
  assert.equal(modeFor('2026-12-31', NOW), 'forecast');
  assert.equal(modeFor('2027-01-01', NOW), 'estimate');
  // 01:00 on the 17th in India is still the 16th in GMT, which is what the service counts.
  assert.equal(modeFor('2027-01-01', Date.parse('2026-12-16T19:30:00Z')), 'estimate');
});

test('weather is requested in GMT, from the day before', async () => {
  const calls = [];
  await fake({ calls }).readings('forecast', PLANT, '2026-12-25', '2026-12-25');
  assert.equal(calls[0].host, 'api.open-meteo.com');
  assert.equal(calls[0].searchParams.get('timezone'), 'GMT');
  assert.equal(calls[0].searchParams.get('start_date'), '2026-12-24');
});

test('a paid key uses the customer service', async () => {
  const calls = [];
  const weather = createWeather({ fetch: fakeFetch({ calls }), apiKey: 'k' });
  await weather.readings('archive', PLANT, '2025-12-25', '2025-12-25');
  assert.equal(calls[0].host, 'customer-archive-api.open-meteo.com');
  assert.equal(calls[0].searchParams.get('apikey'), 'k');
});

test('the same request is served from memory; failures are not kept', async () => {
  const calls = [];
  const weather = fake({ calls });
  await weather.readings('archive', PLANT, '2025-12-25', '2025-12-25');
  await weather.readings('archive', PLANT, '2025-12-25', '2025-12-25');
  assert.equal(calls.length, 1);

  let tries = 0;
  const failing = createWeather({
    fetch: async () => {
      tries++;
      return new Response('{}', { status: 429 });
    },
  });
  await assert.rejects(failing.places('x'), WeatherError);
  await assert.rejects(failing.places('x'), WeatherError);
  assert.equal(tries, 2);
});

test('forecast: the peak lands at 12:30 IST and the day adds up', async () => {
  const kwAt = async (time) => (await estimate(fake(), PLANT, '2026-12-25', time, NOW)).now.kw;
  near(await kwAt('12:30'), power(5.5, 1000));
  near(await kwAt('12:00'), power(5.5, 900));
  near(await kwAt('23:00'), 0);

  const result = await estimate(fake(), PLANT, '2026-12-25', '12:00', NOW);
  assert.equal(result.mode, 'forecast');
  near(result.units, power(5.5, 5000)); // a triangle 10 hours wide and 1000 high
  assert.equal(result.usual.days, 35);
  assert.equal(result.profile.length, 48);
});

test('tilted panels: more winter sun, less summer sun, nothing at night', () => {
  const flat = { ...PLANT, tilt: 0 };
  const noon = (date) => istMs(date, '12:25');
  const gain = (date) => onPanel(noon(date), PLANT, 0.8) / onPanel(noon(date), flat, 0.8);
  assert.ok(gain('2026-12-21') > 1.3 && gain('2026-12-21') < 1.6);
  assert.ok(gain('2026-06-21') < 1);
  near(panelHour(noon('2026-12-21'), flat, 0.7), 0.7 * cleanHour(noon('2026-12-21'), flat));
  assert.equal(onPanel(istMs('2026-12-21', '22:00'), PLANT, 0.7), 0);
});

test('a single day comes from Visual Crossing', async () => {
  const day = (crossing, date = '2026-12-17') =>
    estimate(fake({ crossing }), PLANT, date, '12:30', NOW);
  const result = await day({ share: 0.6 });
  assert.deepEqual([result.mode, result.source, result.now.text, result.now.temp],
    ['forecast', 'Visual Crossing', 'Partially cloudy', 21]);
  near(result.now.kw, power(5.5, onPanel(istMs('2026-12-17', '12:30'), PLANT, 0.6)));
  // Too much sun in the first minutes after sunrise must not become a jump in output.
  const eager = await day({ share: 0.6, dawn: 30 });
  assert.ok(eager.profile.find((p) => p.time === '07:30').kw < 0.3);
  assert.equal((await day({ share: 0.6, source: 'obs' }, '2025-12-25')).mode, 'recorded');
  // Its long-term averages are not a forecast.
  assert.equal((await day({ share: 0.6, source: 'stats' })).source, 'Open-Meteo');
});

test('Visual Crossing sun that runs late is put back under the real sun', async () => {
  const at = (late) =>
    estimate(fake({ crossing: { share: 0.6, late } }), PLANT, '2026-12-25', '12:00', NOW);
  const [right, late] = [await at(0), await at(1)];
  assert.ok(Math.abs(late.now.kw / right.now.kw - 1) < 0.01, `${late.now.kw} ${right.now.kw}`);
  assert.ok(Math.abs(late.units / right.units - 1) < 0.01);
});

test('far dates use past years, never the forecast', async () => {
  const calls = [];
  const result = await estimate(fake({ calls }), PLANT, '2027-06-15', '12:30', NOW);
  assert.equal(result.mode, 'estimate');
  assert.equal(calls.length, 5);
  assert.ok(calls.every((url) => url.pathname.endsWith('archive')));
  assert.deepEqual([result.usual.fromYear, result.usual.toYear], [2022, 2026]);
});

test('gaps: a forecast becomes an estimate, recent records come from the forecast service', async () => {
  const noForecast = await estimate(fake({ gap: 'forecast' }), PLANT, '2026-12-25', '12:00', NOW);
  assert.equal(noForecast.mode, 'estimate');
  const recent = await estimate(fake({ gap: 'archive' }), PLANT, '2026-12-14', '12:00', NOW);
  assert.equal(recent.mode, 'recorded');
  assert.equal(recent.usual, null);
  assert.equal(await estimate(fake({ gap: 'archive' }), PLANT, '2025-03-14', '12:00', NOW), null);
});

test('past year: 12 complete months, and hourly rows up to yesterday', async () => {
  const readings = await pastYear(fake(), PLANT, NOW);
  const months = monthlyUnits(readings, 5.5, NOW);
  assert.deepEqual([months.length, months[0].month, months[11].month], [12, '2025-12', '2026-11']);
  assert.ok(months.every((m) => m.missing === 0));
  near(months[0].units, 31 * power(5.5, 5000));
  assert.ok(dayReadings(readings, '2026-12-15'));
  const lines = hourlyCsv(readings, 5.5, NOW).trim().split('\r\n');
  assert.equal(lines[0].split(',').length, lines[1].split(',').length);
  assert.ok(lines.some((line) => line.startsWith('2025-12-25,12:30,20,')));
  assert.ok(lines[1].startsWith('2025-12-01,00:30'));
  assert.ok(lines.at(-1).startsWith('2026-12-15,23:30'));
});

test('city search: old names, states, airports and accents', async () => {
  const place = (id, name, admin1, admin2, feature_code = 'PPL') =>
    ({ id, name, admin1, admin2, feature_code, latitude: 27, longitude: 77 });
  const lists = {
    Bengaluru: [place(1, 'Bengaluru', 'Karnataka', 'Bengaluru Urban')],
    delhi: [
      place(2, 'Delhi', 'National Capital Territory of Delhi'),
      place(3, 'Delhi', 'Madhya Pradesh', 'Rewa'),
      place(4, 'Delhi Airport', 'National Capital Territory of Delhi', 'New Delhi', 'AIRP'),
    ],
    sikar: [place(5, 'Sīkar', 'Rajasthan', 'Sikar district')],
  };
  const weather = { places: async (name) => lists[name] ?? [] };
  assert.equal((await findPlaces(weather, 'Bangalore'))[0].name, 'Bengaluru');
  assert.equal((await findPlaces(weather, 'bang'))[0].name, 'Bengaluru');
  assert.deepEqual((await findPlaces(weather, 'Delhi', 'Delhi')).map((p) => p.state), ['Delhi']);
  assert.equal((await findPlaces(weather, 'Delhi')).length, 2);
  const [sikar] = await findPlaces(weather, 'sikar');
  assert.deepEqual([sikar.name, sikar.district], ['Sikar', 'Sikar']);
  assert.deepEqual(await findPlaces(weather, 'j'), []);
});

let server;
let base;
before(async () => {
  server = createApp({ weather: fake(), now: () => NOW });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('http: answers, and explains wrong input', async () => {
  const good = { lat: '26.92', lon: '75.79', date: '2026-12-25', time: '12:00', panels: '10', watt: '550' };
  const ask = async (change) => {
    const response = await fetch(`${base}/api/estimate?${new URLSearchParams({ ...good, ...change })}`);
    return [response.status, await response.json()];
  };
  const [status, body] = await ask({});
  assert.deepEqual([status, body.kwp, body.tilt], [200, 5.5, 27]);
  assert.equal((await ask({ tilt: '0' }))[1].tilt, 0);
  const wrongInputs = [
    { lat: '' }, { lat: '51' }, { panels: '0' }, { panels: '2.5' }, { watt: 'x' }, { date: '2026-02-30' },
    { date: 'x' }, { date: '1990-01-01' }, { time: '25:00' }, { tilt: '95' },
  ];
  for (const wrong of wrongInputs) {
    const [code, reply] = await ask(wrong);
    assert.equal(code, 400, JSON.stringify(wrong));
    assert.ok(reply.error);
  }
  assert.equal((await fetch(`${base}/package.json`)).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
});
