// Two small SVG charts. Each redraws itself when its box changes width.
// The first drawing is animated (see "Motion" in style.css), later ones are not.

const SVG = 'http://www.w3.org/2000/svg';
const observers = new WeakMap();

function add(parent, tag, attributes = {}, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}

/** Animations wait until the chart is on screen: the months are often below the fold. */
const onScreen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    target.classList.add('seen');
    onScreen.unobserve(target);
  }
}, { threshold: 0.3 });

function drawOnResize(box, draw) {
  observers.get(box)?.disconnect();
  let width = 0;
  const observer = new ResizeObserver(() => {
    if (box.clientWidth && box.clientWidth !== width) {
      const first = !width;
      width = box.clientWidth;
      draw(width);
      if (first) {
        box.firstChild.classList.add('fresh');
        onScreen.observe(box.firstChild);
      }
    }
  });
  observer.observe(box);
  observers.set(box, observer);
}

/** Round tick values from 0 to just above `max`. */
function ticks(max) {
  if (!(max > 0)) return [0, 1];
  const rough = max / 4;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * ten).find((n) => n >= rough);
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) => Number((i * step).toPrecision(6)));
}

function frame(box, width, height, values, unit) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('height', height);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  box.replaceChildren(svg, tip);

  const labels = values.map((v) => v.toLocaleString('en-IN'));
  const plot = { left: 12 + 7 * Math.max(...labels.map((l) => l.length)), right: width - 12, top: 28, bottom: height - 26 };
  const top = values.at(-1);
  const y = (v) => plot.bottom - (v / top) * (plot.bottom - plot.top);
  values.forEach((v, i) => {
    add(svg, 'line', { class: 'grid', x1: plot.left, x2: plot.right, y1: y(v), y2: y(v) });
    add(svg, 'text', { x: plot.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, labels[i]);
  });
  add(svg, 'text', { x: 0, y: 12 }, unit);

  const showTip = (x, value, lines) => {
    const strong = document.createElement('strong');
    strong.textContent = value;
    tip.replaceChildren(strong, ...lines.map((line) => {
      const div = document.createElement('div');
      div.textContent = line;
      return div;
    }));
    tip.hidden = false;
    const left = x + 14 + tip.offsetWidth > width ? x - 14 - tip.offsetWidth : x + 14;
    tip.style.left = `${Math.max(0, left)}px`;
  };
  return { svg, tip, plot, y, showTip };
}

/** points: [{ time, kw, low, high }] every half hour; chosen: { time, kw }. */
export function dayChart(box, points, chosen, format) {
  const hour = (time) => Number(time.slice(0, 2)) + Number(time.slice(3)) / 60;
  const shown = points.filter((p) => hour(p.time) >= 4 && hour(p.time) <= 20);
  const values = ticks(Math.max(...points.map((p) => Math.max(p.kw, p.high ?? 0))));

  drawOnResize(box, (width) => {
    const { svg, tip, plot, y, showTip } = frame(box, width, 260, values, 'kW');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Power in kW through the day. The table below has every value.');
    const x = (h) => plot.left + ((h - 4) / 16) * (plot.right - plot.left);
    const path = (list, pick) => list.map((p) => `${x(hour(p.time)).toFixed(1)},${y(pick(p)).toFixed(1)}`).join('L');

    for (let h = 4; h <= 20; h += width < 520 ? 4 : 2) {
      add(svg, 'text', { x: x(h), y: plot.bottom + 20, 'text-anchor': 'middle' }, `${String(h).padStart(2, '0')}:00`);
    }
    if (shown[0].high != null) {
      const back = [...shown].reverse();
      add(svg, 'path', { class: 'band', d: `M${path(shown, (p) => p.high)}L${path(back, (p) => p.low)}Z` });
    }
    add(svg, 'path', { class: 'curve', pathLength: 1, d: `M${path(shown, (p) => p.kw)}` });

    const at = hour(chosen.time);
    if (at >= 4 && at <= 20) {
      const cx = x(at);
      add(svg, 'line', { class: 'chosen', x1: cx, x2: cx, y1: plot.top - 8, y2: plot.bottom });
      add(svg, 'circle', { class: 'dot', cx, cy: y(chosen.kw), r: 6 });
      const anchor = at > 17 ? 'end' : at < 7 ? 'start' : 'middle';
      add(svg, 'text', { class: 'value', x: cx, y: plot.top - 13, 'text-anchor': anchor }, `${chosen.time} · ${format(chosen.kw)}`);
    }

    const cross = add(svg, 'line', { class: 'cross', y1: plot.top, y2: plot.bottom, visibility: 'hidden' });
    const hit = add(svg, 'rect', {
      class: 'hit', x: plot.left, y: plot.top, width: plot.right - plot.left, height: plot.bottom - plot.top,
    });
    hit.addEventListener('pointermove', (event) => {
      const pointer = event.clientX - svg.getBoundingClientRect().left;
      const p = shown.reduce((a, b) =>
        (Math.abs(x(hour(b.time)) - pointer) < Math.abs(x(hour(a.time)) - pointer) ? b : a));
      const px = x(hour(p.time));
      cross.setAttribute('x1', px);
      cross.setAttribute('x2', px);
      cross.setAttribute('visibility', 'visible');
      showTip(px, format(p.kw), [p.time, ...(p.high == null ? [] : [`Usual ${format(p.low, p.high)}`])]);
    });
    hit.addEventListener('pointerleave', () => {
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
    });
  });
}

/** months: [{ label, units, lines }] */
export function yearChart(box, months, format) {
  const values = ticks(Math.max(...months.map((m) => m.units ?? 0)));
  drawOnResize(box, (width) => {
    const { svg, tip, plot, y, showTip } = frame(box, width, 240, values, 'kWh (units)');
    svg.setAttribute('role', 'group');
    svg.setAttribute('aria-label', 'Electricity per month');
    const slot = (plot.right - plot.left) / months.length;
    const barWidth = Math.min(24, slot - 4);
    months.forEach((m, i) => {
      const middle = plot.left + slot * (i + 0.5);
      const [short, year] = m.label.split(' ');
      add(svg, 'text', { x: middle, y: plot.bottom + 18, 'text-anchor': 'middle' }, width < 520 ? short[0] : short);
      if (width >= 520 && (i === 0 || short === 'Jan')) {
        add(svg, 'text', { x: middle, y: plot.bottom + 33, 'text-anchor': 'middle' }, year);
      }
      if (m.units == null) return;
      const hit = add(svg, 'rect', {
        class: 'hit', x: plot.left + slot * i, y: plot.top, width: slot, height: plot.bottom - plot.top,
        tabindex: 0, role: 'img', 'aria-label': `${m.label}: ${format(m.units)}`,
      });
      const left = middle - barWidth / 2;
      const top = y(m.units);
      const r = Math.min(4, plot.bottom - top);
      const bar = add(svg, 'path', {
        class: 'bar',
        'pointer-events': 'none',
        d: `M${left},${plot.bottom}V${top + r}q0,${-r} ${r},${-r}h${barWidth - 2 * r}q${r},0 ${r},${r}V${plot.bottom}Z`,
      });
      bar.style.setProperty('--i', i);
      const show = () => showTip(middle, format(m.units), [m.label, ...m.lines]);
      const hide = () => { tip.hidden = true; };
      hit.addEventListener('pointerenter', show);
      hit.addEventListener('pointerleave', hide);
      hit.addEventListener('focus', show);
      hit.addEventListener('blur', hide);
    });
  });
}
