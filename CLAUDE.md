# Focus — project notes for Claude

A personal goals & to-do dashboard, built as a Progressive Web App.

## Preferences (keep to these)
- **No dependencies.** Plain HTML, CSS and JavaScript only. No frameworks, no npm packages, no build step, no CDNs.
- **Mobile-first.** Design for 360–430px wide phones first; desktop just centres the same layout. Tap targets ≥ 44px, primary actions within thumb reach (bottom tab bar, floating add button).
- **Keep it simple.** Prefer a few clear functions over abstractions. Don't add files unless there's a real reason.

## Structure
- `index.html` – app shell, all views and dialogs
- `styles.css` – theme variables (light/dark) and components
- `app.js` – storage, helpers, and one section per feature (tasks, home, goals, week, settings, PWA)
- `manifest.json`, `sw.js`, `icons/` – installability and offline support
- `README.md` – run locally and deploy

## Conventions
- All data lives in `localStorage` under `focus.v1`. Every read/write goes through `readStorage` / `writeStorage` (try/catch). Data loaded from storage or imported from JSON passes through `normalizeState`.
- Dates are local `YYYY-MM-DD` strings; use the date helpers in `app.js`, never `toISOString()` for a day.
- User text is always escaped with `esc()` before it goes into HTML.
- When you change any cached file, bump `VERSION` in `sw.js` and the matching `?v=` on `styles.css`/`app.js` in `index.html`, so installed copies update cleanly.
- Commit after each working feature.
