# Setup: login and cloud storage

Everything here works in a web browser. You need your Cloudflare and GitHub accounts.
It takes about 30 minutes.

**Never write your username or password in a file, a commit or a chat.** They only go into
Cloudflare (step 6) and your password manager.

**Do not clear browser data and do not remove the app from your phone** until step 7 is done.
Your old entries are stored there, and only the old address can read them.

## 1. Make sure the old address works

Your entries belong to the address `https://throbbing-surf-b5f0.kszostak1997.workers.dev`.
A site at another address, for example `weight-loss…workers.dev`, cannot see them.

1. Open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) in Cloudflare.
2. If `throbbing-surf-b5f0` is in the list, go to step 2.
3. If it is not there, bring it back:
   1. If there is a Worker `weight-loss`: open it → **Settings** → **Builds** → **Disconnect**.
      Do not delete it yet.
   2. **Create application** → **GitHub** → repository `kszostak1997/weight-loss`.
   3. Change the project name to exactly `throbbing-surf-b5f0`. Production branch `main`,
      build command empty, deploy command `npx wrangler deploy`.
   4. **Save and Deploy**. Then check that the address above opens the app.
      If Cloudflare gives it another ending than `kszostak1997.workers.dev`, stop: the address must be
      the same as before (**Workers & Pages** → **Your subdomain**).

If Cloudflare opens a pull request that changes `name` in `wrangler.jsonc`, close it. Do not merge it.

## 2. Save a backup of what you have now

Do this on **every** phone or computer where you used the app.

1. Open the app the way you always do, at the old address.
2. **Favourites** → scroll down → **Export a backup file**. Keep the file.
3. If you also made entries at another address (for example `weight-loss…`), export there too.

## 3. Create the database

1. In the **same** Cloudflare account open [D1 SQL database](https://dash.cloudflare.com/?to=/:account/workers/d1).
2. **Create Database** → name `ledger` → **Create**.
3. Copy the **Database ID** (it looks like `1a2b3c4d-1234-…`). It is not a secret.

You do not need to create tables. The app does that itself.

## 4. Put the database ID into the code

1. On github.com open the repository, choose the branch `claude/jolly-ramanujan-eyt9ll`,
   open `wrangler.jsonc` and click the pencil (Edit).
2. Replace `PASTE-YOUR-DATABASE-ID-HERE` with your ID. Keep the quotation marks.
3. **Commit changes** → *Commit directly to the claude/jolly-ramanujan-eyt9ll branch*.

A red ✗ next to a commit on this branch does not matter. Only `main` changes your site.

## 5. Go live

1. On github.com: **Pull requests** → **New pull request** → base `main`, compare
   `claude/jolly-ramanujan-eyt9ll` → **Create pull request** → **Merge pull request**.
2. In Cloudflare open the Worker `throbbing-surf-b5f0` → **Deployments** and wait until the build has finished (1–3 minutes).
3. Open your address. It must say **Almost ready**. Nobody can log in yet.

If the build fails, the old site stays online. The build log shows the reason; most likely the
database ID or the name in `wrangler.jsonc` is wrong.

## 6. Set your username and password

1. Let your password manager create a password: random, 20 characters or more. Do not use a short
   one that you can remember. The minimum is 14 characters.
2. Cloudflare → `throbbing-surf-b5f0` → **Settings** → **Variables and Secrets** → **Add**.
3. Type **Secret**, name `LEDGER_USERNAME`, value: your username.
4. **Add variable**: type **Secret**, name `LEDGER_PASSWORD`, value: your password.
5. **Deploy**.

Choose the type **Secret**, not Text. A Text value can be read in the dashboard, and the next deploy deletes it.

## 7. Log in and move your data

Start with the device that has the most entries.

1. Open the app and log in.
2. The app shows *Data found in this browser*. Tap **Upload to my account**.
   For entries from another address: **Favourites** → **Add data from a backup file** → choose the file from step 2.
3. Check your entries in the calendar.
4. Do the same on your other devices. Data that exists twice is not added twice. If two devices have
   a different value for the same thing, you find both under **Favourites** → **Needs a look**.

The old copy stays in the browser. When you are sure that everything is there, you can delete it with
**Favourites** → **Delete it from this browser**.

## 8. Recommended afterwards

- **Clean up:** delete the Worker `weight-loss` if you have one and your entries from there are moved.
  It would stay a second, open copy of the old app (without your data).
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
