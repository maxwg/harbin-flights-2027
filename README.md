# Harbin to Shenzhen and Guangzhou, early 2027

Flight planner for four travelers (Seattle, New York, Sydney ×2). Each traveler has their own schedule. New York is never alone: Seattle or Sydney is in the same city every night and on the same domestic flights. Seattle and Sydney can stay longer and add cities. Shenzhen and Guangzhou count as one stop, with about four days across both. Each traveler can fly home from Shenzhen, Guangzhou, Hong Kong or Macau. A few trips run the other way, Shenzhen and Guangzhou first and Harbin last (`rev` in `src/engine.js`). Trips leave between mid January and early February and favor short journeys. Everyone is out of Harbin by February 11, before the earliest known closing date of the ice park in ten winters (`LAST_ICE` in `src/engine.js`). The site compares every departure day by cost, travel time and PTO, in US or Australian dollars.

- `index.html`, `harbin-flights-2027.html`: the site, one self-contained file under two names
- `harbin-flights-2027.zip`: the same site, ready to deploy
- `reconciled-data.json`: tickets (round trips and pairs of one-ways), domestic hops, airport transfers and notes. Edit this to update prices.
- `json/trips.json`, `json/index.html`: every suggested trip in full as JSON, as a file and as a page. Built from the data and `fare-checks.json`, which holds the latest fare checks and business class prices
- `src/engine.js`: the rules, ranking and Google Flights links
- `src/page.html`: page template

After changing the data or `src/` (Node 22 or later, on any system):

```bash
node scripts/build.mjs
```

```bash
node --test test/engine.test.mjs
```
