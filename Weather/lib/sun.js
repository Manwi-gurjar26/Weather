// Where the sun is, and how much of the sunlight on flat ground reaches a tilted panel.
// Needed for Visual Crossing, whose free service gives sun on flat ground only.

const RAD = Math.PI / 180;
const HOUR = 3_600_000;
const STEPS = 12; // five-minute steps when averaging over an hour
const GROUND = 0.2; // share of light the ground reflects

const sin = (degrees) => Math.sin(degrees * RAD);
const cos = (degrees) => Math.cos(degrees * RAD);

/**
 * Sunlight above the atmosphere, W/m², on flat ground, and on a south-facing panel.
 * `height` is the sine of the sun's height above the horizon. `clean` is the light on flat ground
 * after the air it crosses, which is much more air when the sun is low (Haurwitz, 1945).
 */
export function sunlight(ms, { lat, lon, tilt }) {
  const days = ms / (24 * HOUR) - 10957.5; // since noon GMT on 1 January 2000
  const orbit = 357.529 + 0.98560028 * days;
  const along = 280.459 + 0.98564736 * days + 1.915 * sin(orbit) + 0.02 * sin(2 * orbit);
  const distance = 1.00014 - 0.01671 * cos(orbit) - 0.00014 * cos(2 * orbit);
  const ascension = Math.atan2(cos(23.439) * sin(along), cos(along)) / RAD;
  const declination = Math.asin(sin(23.439) * sin(along)) / RAD;
  const hourAngle = (18.697374558 + 24.06570982441908 * days) * 15 + lon - ascension;
  const facing = (latitude) =>
    sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hourAngle);
  const full = 1361 / distance ** 2;
  const height = Math.max(0, facing(lat));
  const flat = full * height;
  // A panel tilted south by `tilt` sees the sun as flat ground does that many degrees further south.
  return {
    height,
    flat,
    clean: height ? flat * Math.exp(-0.057 / height) : 0,
    panel: height ? full * Math.max(0, facing(lat - tilt)) : 0,
  };
}

/** Scattered part of the ground light when `clearness` of the light above the air arrives (Erbs, 1982). */
function scattered(clearness) {
  if (clearness <= 0.22) return 1 - 0.09 * clearness;
  if (clearness > 0.8) return 0.165;
  return 0.9511 - 0.1604 * clearness + 4.388 * clearness ** 2
    - 16.638 * clearness ** 3 + 12.336 * clearness ** 4;
}

/** W/m² on the panel at an instant, when `share` of the clean-air light reaches the ground. */
export function onPanel(ms, plant, share) {
  const { height, flat, clean, panel } = sunlight(ms, plant);
  if (!flat) return 0;
  const ground = clean * share;
  const diffuse = ground * scattered(ground / flat);
  // Right at the horizon the ratio of panel to ground runs away, so it is held at 3 degrees.
  const direct = (ground - diffuse) * (panel / flat) * Math.min(1, height / sin(3));
  return direct + (diffuse * (1 + cos(plant.tilt))) / 2 + (ground * GROUND * (1 - cos(plant.tilt))) / 2;
}

const overHour = (endMs, pick) => {
  let sum = 0;
  for (let i = 0; i < STEPS; i++) sum += pick(endMs - HOUR + ((i + 0.5) * HOUR) / STEPS);
  return sum / STEPS;
};

/** Average clean-air light on flat ground in the hour that ends at `endMs`. */
export const cleanHour = (endMs, plant) => overHour(endMs, (ms) => sunlight(ms, plant).clean);

/** Average W/m² on the panel in the hour that ends at `endMs`. */
export const panelHour = (endMs, plant, share) => overHour(endMs, (ms) => onPanel(ms, plant, share));
