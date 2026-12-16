# Solar output by weather

Choose a place in India, a date, a time and the panels. The page shows the weather and how much
electricity the panels make.

## Run

Needs Node.js 20 or later. There is nothing to install.

```
npm start        # then open http://localhost:4780
npm test
```

`PORT` changes the port. `OPEN_METEO_API_KEY` switches to Open-Meteo's paid service, which commercial
use requires; the plan must include past weather.

## Where the weather comes from

| Date | Shown as | Source |
| --- | --- | --- |
| Before today | Recorded | Open-Meteo archive |
| Today to 15 days ahead | Forecast | Open-Meteo forecast |
| Later | Estimate | Average of the same week in the last 5 years (35 days) |

The "usual range" is the range that 8 of those 35 days in 10 fall in.

## How output is calculated

- Power (kW) = panel size (kW) × sun on the panel (W/m²) ÷ 1000 × 0.78
- Units (kWh) for a day = the same sum over its 24 hours

0.78 is the target performance ratio from KiloWattX ADR-124. Panels face south, unshaded. Tilt is the
latitude of the place unless one is entered. ADR-124 uses sun on flat ground instead, so KiloWattX
screens show less in winter; enter tilt 0 to compare.

## Time zone

Weather is requested in GMT and converted here. When asked for `Asia/Kolkata`, Open-Meteo labels its
hourly readings 30 minutes early (checked December 2026).

## API

| Path | Returns |
| --- | --- |
| `/api/places?q=&state=` | Matching places |
| `/api/estimate?lat=&lon=&date=&time=&panels=&watt=&tilt=` | Weather, power and units |
| `/api/history?lat=&lon=&panels=&watt=&tilt=` | Units for each of the last 12 complete months |
| `/api/history.csv?…` | Hourly weather and output, from the start of that period to yesterday |
