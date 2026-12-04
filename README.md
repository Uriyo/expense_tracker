# Daybook_log

A chat-first expense tracker for one person, built for a phone (designed at Samsung S24 size, 360 × 780).
Type or say what you spent; Daybook logs it and keeps the dashboard and the weekly and monthly reports up to date.

```
coffee 150 and auto 80
paid 1200 for electricity yesterday via upi
how much on food this week?
weekly report
undo
```

## Run it

```bash
npm install
npm run dev      # http://localhost:5173 on this computer
npm test         # parser, totals, reports, sync and database schema tests
npm run build    # production build in dist/
```

## Database (Supabase)

The book is kept on the device, so the app opens and logs expenses with no connection. Connect a Supabase
project and it is also kept in Postgres there: backed up, and the same on every device you sign in on.
Without a project the app simply stays local-only.

1. **Point the app at your project.** Copy the two `VITE_` lines from `.env.example` into `.env` and fill them in
   from the project's API settings. The key may be named `VITE_SUPABASE_ANON_KEY` or
   `VITE_SUPABASE_PUBLISHABLE_KEY`. Both values are public by design; row level security guards the data.
   Never put a secret (`sb_secret_…`) or service-role key in a `VITE_` variable.
2. **Create the tables.** With `DB_PASSWORD` (the project's database password) also in `.env`:

   ```bash
   npm run db:push              # applies supabase/migrations/ to the project
   npm run db:push -- --dry-run # shows what it would apply, changes nothing
   ```

   It needs the [Supabase CLI](https://supabase.com/docs/guides/cli) installed but no `supabase login`: the
   project is found from `VITE_SUPABASE_URL`. Without the CLI, paste each file in `supabase/migrations/`
   into the project's SQL editor and run them in name order.
3. **Create your user.** In the dashboard: Authentication → Users → Add user, with auto-confirm ticked.
   Then switch off "Allow new users to sign up" (Authentication → Sign In / Providers), since this is a
   one-person app and its address is public once deployed. The app's own "Create account" button also works
   while sign-ups are on, but with email confirmation on it depends on the confirmation email arriving, and
   Supabase's built-in mailer only delivers to the project team's own addresses.
4. **Rebuild and sign in.** `npm run build` (or restart `npm run dev`), then Settings → Sync → Sign in.
   Whatever is already on the device is uploaded the first time.

How syncing behaves:

- Changes upload a moment after you make them, and an open app checks for other devices' changes every
  minute, when it returns to the foreground, and when the connection comes back.
- If the same expense is changed on two devices, the one that uploads last wins.
- Deleting an expense marks it deleted in the database rather than removing the row, so other devices
  hear about it. "Erase everything" while signed in does this for the whole account. The database refuses
  real row deletions from the app's API for the same reason; to remove rows for good, use the dashboard.
- The Anthropic API key, the theme and the voice language stay on each device.

## Put it on your phone

Daybook is a static site, so any static host works. The host must serve HTTPS: the microphone and
home-screen install both require it.

1. `npm run build`
2. Upload the `dist/` folder to a static host (Netlify, Vercel, Cloudflare Pages, GitHub Pages).
3. Open the address in Chrome on the phone, then menu → **Add to Home screen**.

After the first visit it works offline.

**If the host builds the site itself from the repository** (Vercel, Netlify and Cloudflare Pages do), it
never sees `.env`, which is deliberately kept out of git. The site then builds without a database and
Settings → Sync says "This build is not connected to a database". Add the two variables in the host's
settings and deploy again; they are read at build time, so saving them is not enough.

| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | the same value as in `.env` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` (or `VITE_SUPABASE_ANON_KEY`) | the same value as in `.env` |

On Vercel: Project → Settings → Environment Variables, then Deployments → ⋯ → Redeploy.
Do not add `DB_PASSWORD` there: only `npm run db:push` on your own computer needs it.

To try it on the phone before deploying, with the phone on the same Wi-Fi as this computer:

```bash
npm run phone    # prints an https://192.168.x.x:5173 address
```

Open that address on the phone and accept the certificate warning (the certificate is self-signed).
Offline mode and installing are not available in this preview.

## Where things are

| Path | What it holds |
|---|---|
| `src/lib/parser.ts` | Turns a sentence into expenses, a question, or a command. Start here to teach it new phrasing. |
| `src/lib/categories.ts` | The nine categories and the words that point to each. |
| `src/lib/stats.ts`, `src/lib/report.ts` | Totals, comparisons and the sentences in a report. |
| `src/lib/claude.ts` | Optional: reads messages with Claude when an API key is set in Settings. |
| `src/state/` | Stored data (`reducer.ts` holds every state change) and the chat logic. |
| `src/sync/` | Syncing with Supabase: `engine.ts` decides what goes up and comes down, `supabaseRemote.ts` talks to the database. |
| `supabase/migrations/` | The database schema: tables, row level security, and the trigger that timestamps changes. |
| `src/components/` | The three screens (chat, dashboard, reports) and the sheets. |
| `src/styles.css` | All styling, including the light and dark colour tokens. |

## Your data

Everything is kept in the browser's storage on the device. Signed in (see Database above), it is also kept in
your Supabase project, where only your account can read it.
Settings → **Save a backup** writes a JSON file you can restore later or on another phone.
An Anthropic API key, if you add one, stays on the device and is left out of backups; with a key set,
each message you send is sent to Anthropic to be read.
