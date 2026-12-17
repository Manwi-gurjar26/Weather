// Pure calculations: weather readings in, electricity out. No network here.
//
// A reading is one hour of weather, stamped with a UTC instant (`ms`):
//   sun     W/m² on the panel at that instant
//   sunAvg  W/m² on the panel, averaged over the hour that ends at that instant
//   rain    mm in the hour that ends at that instant
// India is UTC+5:30, so every reading falls on a half hour in Indian time.

export const PERFORMANCE_RATIO = 0.78; // same target as KiloWattX ADR-124
export const HOUR = 3_600_000;
const IST = 5.5 * HOUR;
const INSTANT_FIELDS = ['sun', 'temp', 'cloud', 'humidity', 'wind'];

export const istMs = (date, time) => Date.parse(`${date}T${time}:00Z`) - IST;
export const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
export const istTime = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
export const addDays = (date, n) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);

/** kW (or kWh for an hourly average) from a plant of `kwp` under `sun` W/m². */
export const power = (kwp, sun) => kwp * (sun / 1000) * PERFORMANCE_RATIO;

/** Weather at any minute, interpolated between the hourly readings. Null if there is a gap. */
export function weatherAt(readings, ms) {
  if (!readings.length) return null;
  const position = (ms - readings[0].ms) / HOUR;
  const i = Math.floor(position);
  const before = readings[i];
  const after = readings[i + 1];
  if (!before || !after) return null;
  const share = position - i;
  const out = {};
  for (const field of INSTANT_FIELDS) {
    if (before[field] == null || after[field] == null) return null;
    out[field] = before[field] + (after[field] - before[field]) * share;
  }
  out.rain = after.rain ?? 0;
  const nearest = share < 0.5 ? before : after;
  out.code = nearest.code;
  out.text = nearest.text;
  return out;
}

/** The 24 readings whose hour belongs to this Indian day, or null if any is missing. */
export function dayReadings(readings, date) {
  const day = readings.filter((r) => istDate(r.ms - HOUR / 2) === date);
  return day.length === 24 && day.every((r) => r.sunAvg != null && r.temp != null) ? day : null;
}

export const unitsOf = (day, kwp) => day.reduce((sum, r) => sum + power(kwp, r.sunAvg), 0);

export const HALF_HOURS = Array.from(
  { length: 48 },
  (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`,
);

/** kW every half hour through an Indian day, or null if there is a gap. */
export function dayProfile(readings, date, kwp) {
  const points = HALF_HOURS.map((time) => weatherAt(readings, istMs(date, time)));
  return points.every(Boolean) ? points.map((p) => power(kwp, p.sun)) : null;
}

/** Average, and the range that holds 8 days out of 10. */
export function spread(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (q) => {
    const at = q * (sorted.length - 1);
    const low = Math.floor(at);
    return sorted[low] + ((sorted[low + 1] ?? sorted[low]) - sorted[low]) * (at - low);
  };
  return {
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    low: quantile(0.1),
    high: quantile(0.9),
  };
}

/** The same calendar day in another year; 29 February becomes 28. */
export function sameDayIn(date, year) {
  const monthDay = date.slice(5);
  const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
  return `${year}-${monthDay === '02-29' && !leap ? '02-28' : monthDay}`;
}

/** The latest `count` years before `date` in which the days around it are already over. */
export function pastYears(date, today, reach, count) {
  const years = [];
  for (let year = Number(date.slice(0, 4)) - 1; years.length < count; year--) {
    if (addDays(sameDayIn(date, year), reach) < today) years.push(year);
  }
  return years;
}
