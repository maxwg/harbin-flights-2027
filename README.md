# Harbin + Shenzhen, January 2027

Flight planner for four travelers (Seattle, New York, Sydney ×2). It combines every quoted fare with every other and ranks the trips that work.

- `index.html`, `harbin-flights-2027.html`: the site, one self-contained file under two names
- `harbin-flights-2027.zip`: the same site, ready to deploy
- `reconciled-data.json`: fares, shared legs, airport transfers and notes. Edit this to update prices.
- `src/`: page template and route engine

After changing the data or `src/`:

```bash
node scripts/build.mjs
```

```bash
node --test test/*.mjs
```

Times marked "about" or "clock to confirm" were not captured with the fare. Check them on the booking link.
