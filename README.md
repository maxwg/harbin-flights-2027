# Harbin Flights Explorer 2027 (v9)

> **Always updated to latest flight info** — Last live flight & price check: **Dec 20, 2026 PT (Dec 21, 2026 UTC)** via Google Flights.

Interactive, zero-fabrication flight & rail comparison tool for the 4-person Harbin 2027 trip (**1× SEA, 1× NYC/JFK, 2× SYD**).

## Key Guarantees & Hard Anchors
- **Chinese New Year 2027**: **February 6, 2027** (verified everywhere).
- **Passports**: Unconfirmed (no nationality assumptions; TWOV vs. L-visa flags shown per route).
- **Default Valuation**: Pure **$20/hr** door-to-door time valuation (`ptoRate = $0/day` off by default).
- **Sleeper-Train Hours**: Included in door-to-door totals and rankings by default across all 11 rail routes.
- **Incomplete Snapshots Segregated**: All 15 outbound-only Google Flights snapshots (`GF-57`..`GF-71`) are segregated from complete-route KPIs, charts, and rankings.

## What's New in v9
1. **Smart Compare Modal + `Compare Top 3` Button**: One-click **Compare Top 3** loads the top 3 filtered complete routes straight into side-by-side comparison, highlights the **`✓ Best`** winner per row (Cash, All-In, Value Score, Hours, Zero Extra SYD Nights), supports **Escape / backdrop click** dismissal, and adds a **Copy Compare Link (`#compare=WA-19,WA-38,...`)** that auto-opens the exact comparison when shared.
2. **Traveler-Specific Leg Filter Pills (`All`, `SEA`, `NYC`, `SYD ×2`, `All 4`)**: Inside every itinerary detail view, any traveler can isolate just their own flights + shared legs with one tap.
3. **Interactive Pre-Booking Readiness Checklist**: Per-route collapsible 5-item booking checklist (live fare re-check, passports/TWOV/YVR eTA, baggage/LCC rules, arrival/rail sync, SYD hotel/date-shift check) saved locally in `localStorage`.
4. **Print / Save-as-PDF Mode**: Clean `@media print` layout + **Print / PDF** button in the itinerary header to print or export a clean 1-page PDF of any selected itinerary.

## Included Files
- `index.html` — Self-contained GitHub Pages site (ready to deploy).
- `reconciled-data.json` — Full structured dataset (71 routes + live Dec 20 quotes & price checks).
- `README.md` — Project overview and data provenance.
