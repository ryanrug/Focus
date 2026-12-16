# Focus — goals & to-dos

A calm, mobile-first personal dashboard for daily tasks and long-term goals.
It's a Progressive Web App: install it to your home screen and it works offline.
Plain HTML, CSS and JavaScript — no dependencies, no build step.

## Features

- **Home** – the weather in Linwood, NJ (tomorrow's forecast from 8 pm) (from [Open-Meteo](https://open-meteo.com), free, no
  key; change `WEATHER_PLACE` in `app.js` for another town), a daily quote over your own banner
  photo, a personal greeting, your *Top 3* for today, quick-add, your **schedule** (today,
  tomorrow, and a week at a glance of your timed appointments), daily habits, today's
  meals, goals, currently reading, a mood board of your photos, and this week's mantra. Two
  columns on a computer.
- **Tasks** – title, priority, due date, notes and an optional **bucket** (your own groups,
  e.g. Work, Home, Errands). Tap the circle or **swipe right** to complete. Completed tasks fold
  into a *Done* section. Filter by **Today**, **Upcoming** or **All**, and by bucket; under
  *All buckets* tasks are grouped by bucket. Deleting a bucket keeps its tasks.
- **Habits** – daily habits (e.g. *Take vitamins*). Tick them off each day on Home or in the
  weekly grid, with a streak for each.
- **Goals** – title, target, deadline and progress. Add milestones and the progress bar
  updates itself as you tick them off (or use the ±10% buttons for goals without milestones).
- **Recipes** – search thousands of recipes (from [TheMealDB](https://www.themealdb.com), free,
  no key), browse by category or tap *Ideas*, and save favourites (♥) or add your own. From a
  recipe: **add it to the meal plan** (it links from Home's meals card) or **add its ingredients
  to the grocery list** (untick what you already have). Saved recipes work offline.
  **Paste a link** from any recipe site (or an Instagram post) into the search box to save it as a
  recipe. This goes through your Google Apps Script (the same one as Google Calendar), because
  websites don't let other websites read their pages directly.
- **Grocery list** – (Home or Recipes → *Grocery list*) items grouped by store section, added by
  hand ("milk, 6 eggs, bread" adds three) or from recipes; matching items are combined
  ("1 cup" + "1/2 cup" → "1 1/2 cups"). Tap an item to edit it, tick it into the cart, and
  share or copy the list as text.
- **Toddler** – a tab for your daughter (add her name in Settings): what's planned today, the rest
  of the week, a bank of activity ideas by type (outdoors, crafts, sensory, music…) with
  favourites, and starter ideas to add. On rainy or cold days the "idea for today" sticks to
  indoor activities. Planned activities also show in Home's schedule.
- **More** – Birthdays, This week, Grocery list, Meal planner and Settings.
- **Birthdays** – family and friends sorted by who's next, with how old they're turning (if you
  add the year) and a note for gift ideas. Upcoming birthdays also appear in Home's schedule.
- **Week** – tasks completed per day (vs last week), habits so far, goals on track vs behind,
  and your streak.
- **Meal planner** – breakfast, lunch and dinner for each day, with an optional photo of each (Home → *Plan week*),
  with "copy last week" for routines.
- **Currently reading** – books with page progress, optional cover photo, "+10 pages", and a
  count of books finished this year.
- **Settings** – your name, dark/light theme, your own **mantras** (a new one each Monday),
  banner and mood-board **photos**, Google Calendar, JSON export/import, erase all data.
- **Google Calendar (optional)** – two-way sync of tasks with due dates, plus your other
  events for today on the Home screen. See [Google Calendar](#google-calendar) for setup.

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

## Google Calendar

Two-way sync between tasks and your default Google calendar:

- Every task with a due date becomes an **all-day event**. Edits, completions and deletions
  in Focus are copied to the event.
- Move or rename the event in Google Calendar and the task follows. Put **✓** at the start
  of the event title to mark the task done.
- If both sides changed between syncs, the **newer change wins**.
- Deleting the event in Google Calendar **keeps the task** but stops syncing it.
  Editing the task in Focus adds it back.
- Your other events for today (or the next one coming up) show on the Home screen,
  and stay visible offline.
- **Appointments** you add in Focus (Home → Schedule → **+ Appointment**) become real
  events with their time and place. Edit or move them in either app and the other follows;
  deleting one in Google Calendar deletes it in Focus too. Appointments work without
  Google Calendar as well. If you set up the script before appointments existed, copy the
  setup code again, paste it over the old code, and deploy a new version.

Sync runs when you connect, a few seconds after each change, when you reopen the app,
and when you tap **Sync now** in Settings.

### Setup (about 5 minutes; easiest on a computer)

Focus talks to your calendar through a tiny **Google Apps Script** that runs in your own
Google account. No Google Cloud project, no API keys, and you never have to sign in again.

1. Copy the setup code: tap **Copy setup code** in Focus → Settings → Google Calendar,
   or on a computer open [`calendar-script.txt`](calendar-script.txt) on your site
   (e.g. `https://<you>.github.io/Focus/calendar-script.txt`), select all and copy.
2. Open <https://script.google.com/create> (signed in to the Google account whose calendar
   you want). Replace all the code in the editor with the setup code and click **Save**.
3. **Deploy → New deployment**. Next to "Select type" click ⚙ and pick **Web app**.
   Leave "Execute as" on **Me**, set **Who has access** to **Anyone**, and click **Deploy**.
4. Click **Authorize access** and pick your account. On "Google hasn't verified this app",
   click **Advanced → Go to … (unsafe)**, then **Allow**. It's your own script, so this is expected.
5. Copy the **Web app URL** (ends in `/exec`). In Focus on your phone, paste it into
   Settings → Google Calendar and tap **Connect**. (Email or message it to yourself if you
   did steps 1–4 on a computer.)

Already deployed the wrong code? Paste the right code, save, then
**Deploy → Manage deployments → ✎ → Version: New version → Deploy**. The URL stays the same.

On iPhone, Safari and the home-screen app keep separate data, so connect in the one you use.

### Good to know

- The first Focus app that connects **claims** the script with a secret key that only that
  app knows. After that, the script ignores everything else, even someone who has the link.
- The link and key are stored on your device only and are never included in exports.
- **Disconnect** in Settings stops syncing. Events already created stay in your calendar.
  To cut off access completely, delete the project at <https://script.google.com>.
- One device at a time. To move to a new device, open the script → **Project Settings (⚙)
  → Script Properties**, delete `FOCUS_KEY`, then connect from the new device.

## Your data

Everything is stored in your browser's `localStorage` on that device. Nothing is sent anywhere,
except to Google Calendar if you connect it (tasks with due dates go to your own calendar).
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

The service worker caches the app files. When you change any of them, bump `VERSION`
in `sw.js` and the `?v=` numbers on `styles.css` and `app.js` in `index.html`.
Installed copies then pick up the update the next time they're opened online.

## Money

Under **More → Money**: add each credit card's balance, APR, minimum payment and due day, then the total you can pay each month. Focus picks a strategy (Avalanche = highest APR first, Snowball = smallest balance first), shows how much to pay on each card this month, your debt-free date, total interest, and what paying a bit more would save. Log payments to track progress. Due days appear on the Home schedule. Everything stays on the device.
