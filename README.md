# Harbin to Shenzhen, early 2027

Flight planner for four travelers (Seattle, New York, Sydney ×2). Each traveler has their own schedule. New York is never alone: Seattle or Sydney is in the same city every night and on the same domestic flights. Seattle and Sydney can stay longer and add cities. Trips cover late January and mid to late February, favor short journeys, and show how likely Harbin’s ice park is to be open.

- `index.html`, `harbin-flights-2027.html`: the site, one self-contained file under two names
- `harbin-flights-2027.zip`: the same site, ready to deploy
- `reconciled-data.json`: tickets, domestic hops, airport transfers and notes. Edit this to update prices.
- `src/engine.js`: the rules, ranking and Google Flights links
- `src/page.html`: page template

After changing the data or `src/` (Node 22 or later, on any system):

```bash
node scripts/build.mjs
```

```bash
node --test test/engine.test.mjs
```
