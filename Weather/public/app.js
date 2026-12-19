import { dayChart, yearChart } from './charts.js';

const $ = (id) => document.getElementById(id);
const START = { name: 'Jaipur', district: 'Jaipur', state: 'Rajasthan', lat: 26.91962, lon: 75.78781 };
let place = null;

// ---------- numbers and dates ----------

function round(value) {
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return value.toLocaleString('en-IN', { maximumFractionDigits: decimals });
}
const withUnit = (unit) => (low, high) =>
  (high == null || round(low) === round(high) ? `${round(low)} ${unit}` : `${round(low)}–${round(high)} ${unit}`);
const kw = withUnit('kW');
const kwh = withUnit('kWh');
const dateText = (date, options, language = 'en-GB') =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(language, { timeZone: 'UTC', ...options });

function tomorrowInIndia() {
  return new Date(Date.now() + (24 + 5.5) * 3_600_000).toISOString().slice(0, 10);
}

async function getJson(url) {
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error('The app is not running. Start it again with "npm start".');
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function fillTable(table, head, rows) {
  const row = (cells, tag) => {
    const tr = document.createElement('tr');
    for (const cell of cells) {
      const node = document.createElement(tag);
      node.textContent = cell;
      tr.append(node);
    }
    return tr;
  };
  const thead = document.createElement('thead');
  const tbody = document.createElement('tbody');
  thead.append(row(head, 'th'));
  tbody.append(...rows.map((cells) => row(cells, 'td')));
  table.replaceChildren(thead, tbody);
}

// ---------- motion ----------

const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function rise(nodes) {
  if (isCalm()) return;
  nodes.forEach((node, i) => node.animate(
    [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
    { duration: 450, delay: i * 80, easing: 'cubic-bezier(.2, .7, .2, 1)', fill: 'backwards' },
  ));
}

const counting = new WeakMap();

/** Counts up to `value`. Screen readers get only the final number. */
function countUp(node, value, unit) {
  cancelAnimationFrame(counting.get(node));
  const final = round(value);
  const decimals = final.split('.')[1]?.length ?? 0;
  const spoken = document.createElement('span');
  const seen = document.createElement('span');
  const digits = document.createTextNode(final);
  const small = document.createElement('small');
  spoken.className = 'hidden-text';
  spoken.textContent = `${final} ${unit}`;
  seen.setAttribute('aria-hidden', 'true');
  small.textContent = unit;
  seen.append(digits, ' ', small);
  node.style.width = '';
  node.replaceChildren(spoken, seen);
  if (isCalm() || !(value > 0)) return;

  node.style.width = `${node.getBoundingClientRect().width}px`; // keeps the number beside it still
  let start;
  const step = (time) => {
    start ??= time;
    const done = Math.min(1, (time - start) / 900);
    if (done === 1) {
      digits.data = final;
      node.style.width = '';
      return;
    }
    digits.data = (value * (1 - (1 - done) ** 3)).toLocaleString('en-IN', {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    });
    counting.set(node, requestAnimationFrame(step));
  };
  digits.data = (0).toLocaleString('en-IN', { minimumFractionDigits: decimals });
  counting.set(node, requestAnimationFrame(step));
}

// ---------- city search ----------

let matches = [];
let active = -1;
let searchTimer;
let searchNumber = 0;

function closeList() {
  $('cities').hidden = true;
  $('city').setAttribute('aria-expanded', 'false');
  $('city').removeAttribute('aria-activedescendant');
  active = -1;
}

function choose(chosen) {
  clearTimeout(searchTimer);
  searchNumber++;
  place = chosen;
  $('city').value = chosen.name;
  $('state').value = chosen.state;
  matches = [];
  closeList();
}

function drawList() {
  const items = matches.map((match, i) => {
    const li = document.createElement('li');
    const small = document.createElement('small');
    li.id = `city-${i}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(i === active));
    small.textContent = [match.district, match.state].filter(Boolean).join(', ');
    li.append(match.name, small);
    li.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      choose(match);
    });
    return li;
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.textContent = 'No place found. Check the state and spelling, or try the nearest larger town.';
    items.push(li);
  }
  $('cities').replaceChildren(...items);
  $('cities').hidden = false;
  $('city').setAttribute('aria-expanded', 'true');
  if (active >= 0) $('city').setAttribute('aria-activedescendant', `city-${active}`);
}

async function search() {
  const number = ++searchNumber;
  const q = $('city').value.trim();
  if (q.length < 2) {
    matches = [];
    closeList();
    return;
  }
  try {
    const found = await getJson(`/api/places?${new URLSearchParams({ q, state: $('state').value })}`);
    if (number !== searchNumber) return;
    matches = found;
    active = -1;
    if (document.activeElement === $('city')) drawList();
  } catch (error) {
    if (number === searchNumber) showError(error.message);
  }
}

$('city').addEventListener('input', () => {
  place = null;
  matches = [];
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 250);
});
$('city').addEventListener('blur', closeList);
$('city').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeList();
  if ($('cities').hidden || !matches.length) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active = active < 0 && step < 0 ? matches.length - 1 : (active + step + matches.length) % matches.length;
    drawList();
    $(`city-${active}`).scrollIntoView({ block: 'nearest' });
  }
  if (event.key === 'Enter' && active >= 0) {
    event.preventDefault();
    choose(matches[active]);
  }
});
$('state').addEventListener('change', () => {
  if (place && $('state').value && place.state !== $('state').value) {
    place = null;
    matches = [];
    $('city').value = '';
  }
});

/** Typed but not picked: use the first match, as the list shows it. */
async function resolvePlace() {
  if (place) return;
  clearTimeout(searchTimer);
  const typed = $('city').value.trim();
  if (typed.length < 2) throw new Error('Type a city, town or village.');
  if (!matches.length) await search();
  if (place) return;
  if (!matches.length) throw new Error(`No place called "${typed}" was found. Check the state and spelling.`);
  choose(matches[0]);
}

// ---------- results ----------

function modeText(result) {
  const { usual } = result;
  if (result.mode === 'forecast') {
    return ['Forecast', `From ${result.source}. It can change, so check again closer to the date.`];
  }
  if (result.mode === 'recorded') return ['Recorded', `The weather on record for this day, from ${result.source}.`];
  const day = dateText(result.date, { day: 'numeric', month: 'long' });
  return ['Estimate',
    `No one can forecast a single day this far ahead. This is the average of ${usual.days} days around ${day} in ${usual.fromYear}–${usual.toYear}.`];
}

function skyIcon(text, time, power) {
  if (/thunder/i.test(text)) return 'storm';
  if (/rain|shower|drizzle/i.test(text)) return 'rain';
  if (/fog/i.test(text)) return 'fog';
  if (/part/i.test(text)) return 'part';
  if (/cloudy|overcast|snow/i.test(text)) return 'cloud';
  return power < 0.0005 && (time < '08:00' || time > '16:00') ? 'moon' : 'sun';
}

function skyPicture(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 32 32');
  // Copied rather than <use>d, so that style.css can move the parts.
  svg.append(...$(`sky-${name}`).cloneNode(true).childNodes);
  return svg;
}

function showResult(result) {
  const { usual, now, mode } = result;
  $('where').textContent = `${place.name}, ${place.state}`;
  $('when').textContent = `${dateText(result.date, {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })}, ${result.time}`;
  [$('mode').textContent, $('mode-text').textContent] = modeText(result);
  $('kw-label').textContent = `At ${result.time}`;

  const years = usual && `${usual.fromYear}–${usual.toYear}`;
  $('kw-usual').textContent = now.kw < 0.0005 ? 'No sun on the panels at this time.'
    : usual ? `Usual range ${kw(usual.kw.low, usual.kw.high)}` : '';
  $('units-usual').textContent = usual ? `Usual range ${withUnit('units')(usual.units.low, usual.units.high)}` : '';

  const facts = [
    ['Sky', now.text],
    ['Temperature', mode === 'estimate'
      ? `${Math.round(usual.temp.low)}–${Math.round(usual.temp.high)} °C` : `${round(now.temp)} °C`],
    ['Cloud', `${Math.round(now.cloud)}%`],
    ['Humidity', `${Math.round(now.humidity)}%`],
    ['Wind', `${Math.round(now.wind)} km/h`],
    mode === 'estimate'
      ? ['Rain', `${usual.rainyDays} of ${usual.days} days`]
      : ['Rain in that hour', `${round(now.rain)} mm`],
  ];
  $('weather').replaceChildren(...facts.map(([name, value]) => {
    const div = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = value;
    if (name === 'Sky') {
      div.className = 'sky';
      div.append(skyPicture(skyIcon(now.text, result.time, now.kw)));
    }
    div.append(dt, dd);
    return div;
  }));

  const line = { forecast: 'Forecast', recorded: 'Recorded', estimate: 'Average' }[mode];
  $('day-note').replaceChildren(...[[line, ''], ...(usual ? [[`Usual range, 8 days in 10 (${years})`, 'range']] : [])]
    .map(([text, kind]) => {
      const span = document.createElement('span');
      span.className = kind;
      span.textContent = text;
      return span;
    }));
  $('placeholder').hidden = true;
  $('result').hidden = false;
  countUp($('kw'), now.kw, 'kW');
  countUp($('units'), result.units, 'units');
  rise([...$('result').children]);
  dayChart($('day-chart'), result.profile, { time: result.time, kw: now.kw }, kw);
  fillTable($('day-table'), ['Time', line, ...(usual ? ['Usual range'] : [])],
    result.profile.map((p) => [p.time, kw(p.kw), ...(usual ? [kw(p.low, p.high)] : [])]));
}

function showHistory(months, query) {
  const shown = months.map((m) => ({
    label: dateText(`${m.month}-01`, { month: 'short', year: 'numeric' }, 'en-US'), // "Sep", not "Sept"
    units: m.units,
    lines: m.units == null ? [] : [
      `${kwh(m.units / m.days)} a day`,
      `Average ${Math.round(m.temp)} °C`,
      ...(m.missing ? [`${m.missing} days missing`] : []),
    ],
  }));
  const total = months.reduce((sum, m) => sum + (m.units ?? 0), 0);
  $('history-note').textContent =
    `These panels would have made about ${round(total)} units from ${shown[0].label} to ${shown.at(-1).label}.`;
  $('csv').href = `/api/history.csv?${query}`;
  $('history').hidden = false;
  rise([$('history')]);
  yearChart($('year-chart'), shown, kwh);
  fillTable($('year-table'), ['Month', 'Electricity', 'Per day', 'Average temperature'],
    months.map((m, i) => (m.units == null
      ? [shown[i].label, 'No data', '', '']
      : [shown[i].label, kwh(m.units), kwh(m.units / m.days), `${Math.round(m.temp)} °C`])));
}

function showPlaceholder(text) {
  $('placeholder').className = '';
  $('placeholder').textContent = text;
  $('placeholder').hidden = false;
}

let runNumber = 0;

async function run({ scroll = false } = {}) {
  const number = ++runNumber;
  const sections = [$('result'), $('history')];
  showError('');
  sections.forEach((s) => s.classList.add('loading'));
  $('form').querySelector('button').textContent = 'Loading…';
  try {
    await resolvePlace();
    if (number !== runNumber) return;
    const plant = new URLSearchParams({
      lat: place.lat, lon: place.lon, panels: $('panels').value, watt: $('watt').value, tilt: $('tilt').value,
    });
    const when = new URLSearchParams({ date: $('date').value, time: $('time').value });
    const result = await getJson(`/api/estimate?${plant}&${when}`);
    if (number !== runNumber) return;
    showResult(result);
    $('result').classList.remove('loading');
    if (scroll && $('result').getBoundingClientRect().top > innerHeight / 2) {
      $('result').scrollIntoView({ behavior: isCalm() ? 'auto' : 'smooth' });
    }
    const months = await getJson(`/api/history?${plant}`);
    if (number === runNumber) showHistory(months, plant);
  } catch (error) {
    if (number !== runNumber) return;
    showError(error.message);
    // Never leave the previous answer on screen under new inputs.
    sections.filter((s) => s.classList.contains('loading')).forEach((s) => { s.hidden = true; });
    if ($('result').hidden) showPlaceholder('The answer will appear here.');
  } finally {
    if (number === runNumber) {
      sections.forEach((s) => s.classList.remove('loading'));
      $('form').querySelector('button').textContent = 'Show output';
    }
  }
}

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  run({ scroll: true });
});

function showSize() {
  const size = (Number($('panels').value) * Number($('watt').value)) / 1000;
  $('size').textContent = size > 0 ? `${round(size)} kW in all` : '';
}
$('panels').addEventListener('input', showSize);
$('watt').addEventListener('input', showSize);

showSize();
$('date').value = tomorrowInIndia();
try {
  for (const state of await getJson('/api/states')) $('state').add(new Option(state));
  choose(START);
  run();
} catch (error) {
  showError(error.message);
  showPlaceholder('The answer will appear here.');
}
