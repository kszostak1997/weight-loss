# Ledger

A calorie ledger built around one idea: the day's number should be impossible to ignore.

## Setting it up

The app is private: it needs a login, and a small server part that checks it and
stores the data. [`SETUP.md`](../SETUP.md) has all steps; they only need a browser.

On the phone: open the address in Chrome, log in, then Menu → **Add to Home screen**.
It installs as a standalone app and works offline.

## Files

| File | What it is |
|---|---|
| `ledger/index.html` | The whole app, including the embedded Roboto webfont. No build step. |
| `ledger/sync.js` | Keeps the data on the device and in the cloud the same. Also reads data from before the login. |
| `ledger/sw.js` | Offline copy of the app, network-first so redeploys are picked up. |
| `ledger/manifest.webmanifest`, `ledger/icon-*.png` | Make it installable. |
| `worker/index.js` | The server part (a Cloudflare Worker). Every request goes through it first. |
| `worker/auth.js`, `worker/pages.js` | Login, sessions, login limit; the login page. |
| `worker/sync.js`, `worker/schema.js` | The data endpoint; the database tables (created on first use). |
| `wrangler.jsonc` | Tells Cloudflare what to deploy and which database to use. |
| `test/` | `npm install`, then `npm test`. Runs the real Worker locally with a made-up login. Needs Playwright with Chromium. |

## Screens

Five tabs: **Today** (the gauge and today's log), **Activity** (the conditioning
plan, steps, custom exercises), **Calendar**, **Progress**, **Favourites**.

Progress is also where your body stats, weigh-ins, pace and protein target live —
there's no separate settings screen. Weigh-ins, Pace and Protein sit right after
the projected-weight chart, near the top, and take effect the moment you tap a
different option — no save step, since there's nothing to validate together (unlike
Body, see below). The **Body** card (age, height, sex, starting/target weight)
lives at the very bottom instead, since those are numbers you set once and rarely
touch again: before a profile exists it's shown as an open form; once saved it
collapses to a summary with a **Change initial setup** button that reopens the
same form, still explicitly saved (age/height/sex/weight all get validated
together before anything downstream recalculates).

Favourites holds exactly what its name says — reusable meals and reusable
exercises — plus **Account** (sync, log out) and **Data** (export/add a backup/erase)
at the bottom, since they have to live somewhere and this is the closest thing left to a settings screen.

## Colour

One rule: **colour is reserved for verdicts, everything else is ink.**

A verdict is anywhere the app says good or bad — and every verdict is judged against
**maintenance**, not against the (often much more aggressive) pace goal. Eating past
your chosen pace budget but still under maintenance is still a deficit, so it still
reads green; red is reserved for actually eating back the whole day's deficit. That
is the gauge, the verdict pill, the calendar day fills, the 14-day chain, and the
"body fat moved" figure. Buttons, nav, the streak pill, "left today" and all chrome
are near-black and grey, so nothing competes with the gauge.

| Token | Value | Used for |
|---|---|---|
| `--ink` | `#16181D` | text, primary button, active nav, streak |
| `--ink-2` | `#5C636E` | secondary text |
| `--ink-3` | `#98A0AC` | labels, units, muted numerals |
| `--line` | `#E5E7EC` | card borders, dividers |
| `--track` | `#E7E9ED` | gauge track, empty calendar days |
| `--neutral` | `#F3F4F6` | the "left today" tile, icon wells |
| `--good` | `#17864F` | under maintenance |
| `--warn` | `#B0710A` | within 10% of maintenance, over the pace goal but not maintenance, and eating far too little |
| `--over` | `#C0392C` | over maintenance |

There is no brand hue and no fifth status hue. Under-eating shares amber rather than
introducing blue, since it is a rare state and a second warning rather than a third verdict.

## Typography

Roboto Variable is embedded in `index.html` as base64 (latin + latin-ext, so Polish
diacritics render properly). Four weights are used and nothing else:

| Weight | Used for |
|---|---|
| 400 | body prose, notes, empty states |
| 500 | secondary text, units, inactive controls |
| 700 | values, headings, buttons, active controls |
| 900 | hero numerals only (the gauge figure, the "to go" figure) |

## Where the data lives

In a Cloudflare D1 database that only the Worker can reach, plus a working copy on
each device where you are logged in (`localStorage`, key `ledger-cloud`). Changes are
stored on the device at once and sent about a second later. Offline they wait and are
sent when the connection is back. An open app also looks for changes every minute.

The data is stored in small pieces (one meal, one weight, one profile field …), so two
devices only touch the same thing when they really change the same thing. Then:

| What happened | Result |
|---|---|
| Both added food, exercises or favourites | Everything is kept. |
| Both changed the same value | The later change is used. The other one is kept under Favourites → **Needs a look**, where you can choose it instead. |
| One changed it, the other deleted it | The changed one stays. |

"Later" goes by the clock of each device.

**Logging out** removes the copy from that device, but only after everything is in the
cloud. "Log out on all devices" ends the other sessions; the copy on those devices stays
until you log out there or clear the site data. A session lasts 30 days.

**Backups:** Favourites → **Export a backup file** writes everything as JSON. **Add data from
a backup file** adds what is missing and never replaces or deletes anything. So entries that
you deleted after the backup come back.

**Data from before the login** (keys `ledger-v2`, `ledger-v1`) is only read, never changed.
The app offers to upload it, and deletes it only when you press the button for it.

## Login

The username and password exist only as the Worker secrets `LEDGER_USERNAME` and
`LEDGER_PASSWORD`. Without them the app stays locked. After 5 wrong tries from one
connection the login is blocked for 15 minutes; all connections together get 100 tries an
hour. Changing the password logs every device out.

## The maths

Weight is simulated forward from what you log, day by day. Weigh-ins are optional —
log one whenever you want, and it snaps that projection back to reality. Once
today's weigh-in exists, both "Log today's weight" buttons (Today and Progress) grey
out and show the logged number instead, so there's no way to accidentally log two
for the same day; deleting it from Progress's weigh-in list re-enables them.

- **BMR** — Mifflin-St Jeor, recalculated every simulated day from the current projected weight.
- **Maintenance (TDEE)** — BMR × a fixed sedentary multiplier (`BASE_ACTIVITY = 1.2`), plus
  whatever exercise and steps were checked off in the Activity tab for that specific day
  (see below). There's deliberately no "how active are you" dropdown — that used to double-count
  training you'd then also log. Activity is real numbers you check off, not a vibe.
- **Daily budget** — maintenance minus your chosen pace, at 7700 kcal per kg.
  Held at a floor of 1500 kcal (male) / 1200 kcal (female) whatever the pace asks for.
- **Projected weight** — starting weight, then for each logged day
  `weight -= (maintenance - intake) / 7700`. Maintenance is recomputed from the new weight,
  so the budget drifts down as the projection drops, the same way it does in real life.
  If a real weigh-in exists for a day, the projection snaps to that number instead and
  keeps projecting forward from there — the deficit-bank stats stay purely food-log driven,
  only the weight trajectory gets recalibrated.
- **Protein target** — bodyweight × your chosen g/kg (Progress → Protein). Meals and
  favourites can carry protein, fat and carbs in grams (one decimal). The Today screen shows
  a simple bar for protein against that target — more is never penalised the way excess
  calories are — and the plain totals for fat and carbs, which have no target.
- **To go** — projected weight now, minus target weight.

Because it is a model and not a measurement, drift is expected. The 7700 kcal per kg
figure is an average, and under-counted portions push the projection optimistic.
Treat the direction of the curve as the signal, not the third decimal. A weigh-in is
the fastest way to correct that drift when it matters to you.

## Activity tab

The Activity tab holds a weekly conditioning plan (currently a tennis-specific one)
and a daily step count. Checking an exercise or hitting your step goal adds real
calories to *that day's* maintenance and budget — the same way logging exercise
works in most fitness apps — so a hard training day genuinely earns you more food
without throwing off your pace. A 7-day strip lets you switch which day you're
looking at, so you can check off something from yesterday you forgot.

The fixed plan lives in one place in `index.html`: the `PLAN` constant near the top
of the `<script>` block. It's a plain object keyed by weekday, and it's meant to be
edited directly (by asking an AI assistant, or by hand) whenever the conditioning
plan changes — nothing else in the file needs to change when it does. Each exercise
has a stable `id` (don't reuse an id for a different exercise — it's what individual
days' checkmarks are keyed on), a rough `kcal` estimate at a 75&nbsp;kg reference
weight (scaled automatically to the user's current weight), and an optional `video`
URL — when present, a small ▶ link appears next to the exercise, pointing at a
YouTube demonstration, without toggling the checkbox when tapped. Every current
exercise has one filled in; it's fine to leave `video` unset on new items until
there's a good link for them.

**Favourite exercises** can be logged two ways. Most are a single fixed amount
(an evening walk, say) — tap it and it's logged. Ones marked **"Log by count"**
(Favourites → Favourite exercises) instead store a kcal-per-unit figure and a unit
label (e.g. `0.5` kcal per rep) — tapping one opens a small sheet to type how many
you actually did (28 pull-ups → 14 kcal), rather than logging a fixed guess.

On top of the fixed plan, **custom exercises** are free-form: "+ Add exercise" logs
something one-off to whichever day is selected, with its own name and kcal (given
directly, like a meal — not rescaled by bodyweight the way PLAN items are). Checking
"save to favourite exercises" keeps it in Favourites → **Favourite exercises**, so it's a
single tap to log again later — the same favourite/new-entry pattern the food side
already uses.

## Variants

A favourite can hold up to 100 variants, each with its own name, kcal and macros: *Coffee* with
black, with milk, milk and sugar. **+ Add variant** in the favourite editor makes them; on a
favourite that already exists, its current numbers become the first variant. Tapping the favourite
in the Add-meal sheet then shows the variants, with the one used most already chosen, and logs
"Coffee, with milk". **+ New variant** in that sheet adds one on the spot. The search also looks at
variant names.

Changing or deleting a variant never changes meals that are already logged. A favourite and its
variants are one record for the sync, so if two devices change the same favourite at the same time,
both versions are shown under **Needs a look**.

## Shop products

**Find a shop product** (in a new entry, in a favourite, and as **+ From a product** for a
variant) searches [Open Food Facts](https://world.openfoodfacts.org) by name, brand or barcode,
for products sold in Poland, optionally only those of Auchan, Carrefour or Kaufland. The shops
have no public database of their own. Pick a product and a portion, and the form is filled in.

- The search runs on the button, not while typing: their limit is 10 searches a minute per
  user, and the app stops at 9. The device asks them directly and sends only the search words.
- The data is made by volunteers under the
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Numbers can be missing
  or wrong, and many products have no shop, so "All shops" finds more.
- What is saved is a copy. Later changes in their database do not change a favourite.

**Scan** (next to the search in the Add-meal sheet) reads the barcode with the camera. It uses the
barcode reader of the browser, so the button only appears where there is one: Chrome on Android,
not iPhone or most desktop browsers. Typing the digits works everywhere. No picture leaves the device.

A favourite or variant that came from a product keeps its barcode. Scanning it again opens that
favourite, with your own numbers and also offline. A product that is missing in the database can
be typed from its label once (**Type the label**, numbers for 100 g), and is then remembered too.

## Changing a logged meal

Tap a meal on Today or in the calendar to change its name, portion or numbers. The favourite it
came from stays as it is.

## Food categories

Favourites (the Favourites tab and the Add-meal sheet) can carry any combination of
`categories` — Breakfast, Main, Snacks, Drinks — since plenty of foods are more
than one thing (yoghurt is both a snack and a breakfast). A chip row above the
list filters by a single category at a time, for picking something faster on a
typical day; the favourite itself can still match several chips. Leaving every
category unchecked when saving falls back to Main. Meals logged to the day's
ledger don't carry categories themselves — only the reusable favourites do,
since that's what the chips are filtering.

## Android app

An Android app that only opens the address (a Trusted Web Activity, made with
[PWABuilder](https://www.pwabuilder.com) or Bubblewrap) works with the login.
`.well-known/assetlinks.json` connects the app to the address and stays public for that.
The file still names the app that was made for the old address (`throbbing-surf-b5f0`); a new
app for the current address needs its own entry there.
Copying the files into an app (Capacitor) does not work any more, because the app has to
be opened from the address where its login and data are.
