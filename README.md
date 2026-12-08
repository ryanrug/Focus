# Focus — goals & to-dos

A calm, mobile-first personal dashboard for daily tasks and long-term goals.
It's a Progressive Web App: install it to your home screen and it works offline.
Plain HTML, CSS and JavaScript — no dependencies, no build step.

## Features

- **Home** – your *Top 3* for today, a quick-add box and a snapshot of active goals.
- **Tasks** – title, priority, due date and notes. Tap the circle or **swipe right** to complete.
  Completed tasks fold into a *Done* section. Filter by **Today**, **Upcoming** or **All**.
- **Goals** – title, target, deadline and progress. Add milestones and the progress bar
  updates itself as you tick them off (or use the ±10% buttons for goals without milestones).
- **Week** – tasks completed this week (per day, compared with last week), goals on track
  vs behind, and your current streak.
- **Settings** – dark/light theme, JSON export/import for backups, erase all data.

### How things are calculated

- **Top 3**: open tasks due today or overdue, ordered by priority (then due date).
  If there are fewer than three, tasks without a due date fill the gaps.
- **On track**: a goal is on track when its progress is no more than 10 points behind
  the share of time that has passed between creating it and its deadline.
  Past the deadline and not finished = overdue.
- **Streak**: consecutive days on which you completed at least one task.
  Today doesn't break the streak until it's over.

## Run it locally

Any static file server works. With Python (pre-installed on macOS and most Linux):

```bash
cd focus
python3 -m http.server 8000
```

Open <http://localhost:8000>.

> Opening `index.html` straight from disk (`file://`) mostly works, but the service worker
> (offline mode and installing) needs a real server.

### Open it on your phone (same Wi-Fi)

1. Start the server so other devices can reach it:
   ```bash
   python3 -m http.server 8000 --bind 0.0.0.0
   ```
2. Find your computer's local IP address:
   - **macOS**: `ipconfig getifaddr en0`
   - **Windows**: `ipconfig` → "IPv4 Address"
   - **Linux**: `hostname -I`
3. On your phone, open `http://<that-ip>:8000`, e.g. `http://192.168.1.23:8000`.
   If it doesn't load, allow Python through your computer's firewall.

The app runs fine this way, but **offline mode and "Add to Home Screen" as an app need
HTTPS** (browsers only allow service workers on HTTPS or `localhost`). For the full PWA
experience on your phone, deploy it (free, a couple of minutes) as below.

## Deploy for free

### GitHub Pages

1. Create a new repository on GitHub and push this folder:
   ```bash
   git remote add origin https://github.com/<you>/focus.git
   git push -u origin main
   ```
2. In the repository: **Settings → Pages → Build and deployment**,
   Source: *Deploy from a branch*, Branch: `main`, folder: `/ (root)`. Save.
3. After a minute your app is live at `https://<you>.github.io/focus/`.

All paths are relative, so it works from a sub-folder like `/focus/`.

### Netlify

- **Drag and drop**: go to <https://app.netlify.com/drop> and drop the `focus` folder. Done.
- **From Git**: *Add new site → Import an existing project*, pick the repository,
  leave the build command empty and set the publish directory to `.` (the root).

## Install on your phone

- **iPhone (Safari)**: open the site → Share → **Add to Home Screen**.
- **Android (Chrome)**: open the site → ⋮ menu → **Install app** (or accept the install prompt).

## Your data

Everything is stored in your browser's `localStorage` on that device only — nothing is sent anywhere.
Each browser/device keeps its own copy, so:

- Use **Settings → Export** regularly to download a backup (`focus-backup-YYYY-MM-DD.json`).
- Use **Settings → Import** to restore it or move your data to another device.
- Clearing site data in your browser erases the app's data.

## Project structure

```
index.html     App shell: views, tab bar, task & goal editors
styles.css     Light/dark theme variables and components
app.js         Storage, helpers and one section per feature
manifest.json  Name, colours and icons for installing
sw.js          Service worker: offline cache
icons/         App icons (SVG source + PNG sizes)
CLAUDE.md      Project preferences for AI-assisted edits
```

## Updating the app

The service worker caches the app files. When you change any of them, bump the
version in `sw.js` (`const CACHE = 'focus-v2'`) so installed copies pick up the update
(they refresh on the next launch after the new version downloads).
