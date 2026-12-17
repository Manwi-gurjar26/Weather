# Solar output by weather

Choose a place in India, a date, a time and the panels. The page shows the weather and how much
electricity the panels make.

## Run

Needs Node.js 20.12 or later. There is nothing to install.

```
npm start        # then open http://localhost:4780
npm test
```

Settings go in a file called `.env` next to `server.js`, one `NAME=value` per line; git ignores it.

`PORT` changes the port. `VISUAL_CROSSING_API_KEY` is optional: without it the free no-key service is
used, which allows commercial use within limits it does not publish. `OPEN_METEO_API_KEY` switches to Open-Meteo's paid service, which commercial
use requires; the plan must include past weather.

## Where the weather comes from

| Date | Shown as | Source |
| --- | --- | --- |
| Before today | Recorded | Visual Crossing |
| Today to 14 days ahead | Forecast | Visual Crossing |
| 15 days ahead | Forecast | Open-Meteo |
| Later | Estimate | Open-Meteo: average of the same week in the last 5 years (35 days) |

When Visual Crossing fails, reaches its limit or has gaps, Open-Meteo answers; the page names the source.
The usual range, the last 12 months, the CSV and city search always use Open-Meteo, because Visual
Crossing counts every hour of past weather as a record: a year is 8,760, against 1,000 free a day.

The "usual range" is the range that 8 of those 35 days in 10 fall in.

## How output is calculated

- Power (kW) = panel size (kW) × sun on the panel (W/m²) ÷ 1000 × 0.78
- Units (kWh) for a day = the same sum over its 24 hours

0.78 is the target performance ratio from KiloWattX ADR-124. Panels face south, unshaded. Tilt is the
latitude of the place unless one is entered. ADR-124 uses sun on flat ground instead, so KiloWattX
screens show less in winter; enter tilt 0 to compare.

Visual Crossing gives sun on flat ground for free and sun on a tilted panel only on paid plans, so
`lib/sun.js` works out the tilt. Over a year it is within about 3% of Open-Meteo's own tilted values.
From 3 days ahead, Visual Crossing's hourly sun runs over half an hour late, so only its total for the
day is used, spread over the hours by the height of the sun.

## Time zone

Weather is requested in GMT and converted here. When asked for Indian time, both services label
their hourly readings 30 minutes off (checked December 2026).

## API

| Path | Returns |
| --- | --- |
| `/api/places?q=&state=` | Matching places |
| `/api/estimate?lat=&lon=&date=&time=&panels=&watt=&tilt=` | Weather, power and units |
| `/api/history?lat=&lon=&panels=&watt=&tilt=` | Units for each of the last 12 complete months |
| `/api/history.csv?…` | Hourly weather and output, from the start of that period to yesterday |
