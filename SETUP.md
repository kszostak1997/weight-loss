# Setup: login and cloud storage

Everything here works in a web browser. You need your Cloudflare and GitHub accounts.
It takes about 30 minutes.

**Never write your username or password in a file, a commit or a chat.** They only go into
Cloudflare (step 6) and your password manager.

**Do not clear browser data** until step 7 is done. Entries that you made so far are stored
only in the browser, separately for each address of the app.

## 1. Check the Worker

1. Open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) in Cloudflare
   and open the Worker `weight-loss`. Its address is shown there (`weight-loss.….workers.dev`).
2. **Settings** → **Builds**: it should show the repository `kszostak1997/weight-loss` and the
   production branch `main`. If it shows nothing: **Connect** → GitHub → choose the repository →
   branch `main` → build command empty → deploy command `npx wrangler deploy`.

## 2. Save what you have now

Open the app at the new address → **Favourites** → scroll down → **Export a backup file**. Keep the
file. Do this on every device where you made entries. For entries from the old Worker see step 8.

## 3. Create the database

1. In the **same** Cloudflare account open [D1 SQL database](https://dash.cloudflare.com/?to=/:account/workers/d1).
2. **Create Database** → name `ledger` → **Create**.
3. Copy the **Database ID** (it looks like `1a2b3c4d-1234-…`). It is not a secret.

You do not need to create tables. The app does that itself.

## 4. Put the database ID into the code

1. On github.com open the file
   [`wrangler.jsonc`](https://github.com/kszostak1997/weight-loss/edit/main/wrangler.jsonc) in the branch `main`
   and click the pencil (Edit).
2. Replace `PASTE-YOUR-DATABASE-ID-HERE` with your ID. Keep the quotation marks.
3. **Commit changes** → *Commit directly to the main branch*.

Until you do this, every build fails (red ✗) and the site stays as it was.

## 5. Wait until it is live

1. In Cloudflare open the Worker `weight-loss` → **Deployments** and wait until the build has finished (1–3 minutes).
2. Open your address. It must say **Almost ready**. Nobody can log in yet.

If the build fails, the old site stays online. The build log shows the reason; most likely the
database ID is wrong.

## 6. Set your username and password

1. Let your password manager create a password: random, 20 characters or more. Do not use a short
   one that you can remember. The minimum is 14 characters.
2. Cloudflare → `weight-loss` → **Settings** → **Variables and Secrets** → **Add**.
3. Type **Secret**, name `LEDGER_USERNAME`, value: your username.
4. **Add variable**: type **Secret**, name `LEDGER_PASSWORD`, value: your password.
5. **Deploy**.

Choose the type **Secret**, not Text. A Text value can be read in the dashboard, and the next deploy deletes it.

## 7. Log in and move your data

Start with the device that has the most entries.

1. Open the app and log in.
2. If the app shows *Data found in this browser*: tap **Upload to my account**.
   If you have a backup file from somewhere else: **Favourites** → **Add data from a backup file**.
3. Check your entries in the calendar.
4. Do the same on your other devices. Data that exists twice is not added twice. If two devices have
   a different value for the same thing, you find both under **Favourites** → **Needs a look**.

The old copy stays in the browser. When you are sure that everything is there, you can delete it with
**Favourites** → **Delete it from this browser**.

## 8. Entries from the old Worker (only if you need them)

The old Worker `throbbing-surf-b5f0` had another address, and the new address cannot see entries that
were made there. They are still in the browser that you used, as long as you did not clear its data.
If you have a backup file from there, add it as in step 7 and skip this.

1. **Workers & Pages** → **Create application** → **GitHub** → `kszostak1997/weight-loss`. Change the
   project name to exactly `throbbing-surf-b5f0`, branch `main` → **Save and Deploy**.
   It uses the same database, so everything ends up in the same account.
2. Add the same two secrets there (step 6).
3. On each device where you used the old app, open `https://throbbing-surf-b5f0.kszostak1997.workers.dev`
   in the same browser as back then, log in, and tap **Upload to my account**.
4. Check that the entries are at the new address too. Then delete the Worker `throbbing-surf-b5f0`.

## 9. Recommended afterwards

- **On the phone:** open the new address in Chrome → Menu → **Add to Home screen**. An Android app that
  was made for the old address does not open the new one.
- **Hide the code:** GitHub → repository → **Settings** → **General** → *Danger Zone* →
  **Change visibility** → private. The site stays online, because Cloudflare hosts it. Do not remove
  the *Cloudflare Workers and Pages* app from the repository.
- **Protect the accounts:** switch on two-factor login for Cloudflare and GitHub. Who can get into
  Cloudflare can read your data.
- **On the company laptop:** log out when you are done. That removes your data from that browser.

## Later

- **Change the password:** step 6 again with a new value. All devices are logged out.
- **Forgot the password:** the same. Your data stays.
- **Lost a phone:** change the password. The phone can then not load or change anything any more, but
  what it had already stored stays on it, so also erase it with *Find My Device*.
- **Too many wrong tries:** wait 15 minutes.
