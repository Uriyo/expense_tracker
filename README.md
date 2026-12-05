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

### Cart screenshots (Zepto, Swiggy, Instamart, Blinkit…)

Tap the picture button beside the message box and pick one or more screenshots of a cart, checkout page or
order summary. Several screenshots of one long cart are read as a single order. Google's Gemini (on the
Gemini API's free tier) reads the items, their
prices, the fees (delivery, handling, platform, taxes, tip), any coupon savings and the total paid, then a sheet
shows it all to check before anything is logged:

- change a price or remove an item (the total follows), correct the total or the date;
- **One entry** logs the order as a single expense ("Zepto order, 5 items"), filed under the cart's main category;
- **Each item** logs every item under its own category, plus one entry for fees and taxes. Savings are shared
  across the items so the entries add up exactly to what was paid. This is the default when a cart spans
  categories, so the dashboard shows the shampoo and the charger where they belong.

### Payment screenshots (CRED, Google Pay, PhonePe, Paytm…)

Send or share a payment receipt or transaction details screen the same way. Gemini tells it apart from a cart
and reads who was paid, the amount, the date and how it was paid (UPI, card, bank, wallet). A sheet shows it to
check before anything is logged: correct the amount, write what it was for ("Vegetables" rather than a shop's
name), pick the category, date and payment method, then log it as one entry. The sheet warns when:

- the payment is not spending: a credit card bill (logging it as well as the purchases on the card counts them
  twice), money moved to your own account or wallet, or an investment;
- it is already in Daybook, typed in when it was paid, so it is not logged twice.

Money received, refunds, failed payments and lists of past transactions are turned away with a short reason.
Send payments one at a time; for a month of them, send the statement instead.

This needs a free Gemini API key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey), added in
Settings → Read screenshots with Gemini. Without one the chat says so and nothing is logged. No Anthropic
key is needed for this.

`GEMINI_KEY` in `.env` (or in the host's environment variables, for a host that builds the site) is built into
the app and used for anyone who has not entered a key of their own. **That key is public once deployed:** anyone
can read it from the site's JavaScript and spend its quota. Use a free-tier key from a Google project with no
billing set up, so the worst case is running out of free requests, not a bill. If it gets abused, delete it in
AI Studio and make a new one.

The free models are often busy. Daybook tries `gemini-4-hydrogen`, then `gemini-3.6-flash`, then
`gemini-3.5-flash-lite`, and goes round once more after a short pause; reading a cart usually takes 10–60
seconds. When all are busy, or the free daily limit is used up, the chat says to try again later.

### Less typing

- **One-tap entries.** Things logged more than once at the same price ("Chai ₹20", "Auto ₹80") appear as
  buttons above the message box, the ones usually logged around this time first. A tap logs it for today. They
  hide while you type.
- **"You usually log lunch by 1 pm."** When something logged on most days is missing an hour after its usual
  time, a card in the chat offers it in one tap. Weekday habits are not expected at the weekend. When nothing was
  logged for yesterday, the card offers to add something for yesterday instead. One card shows at a time, and
  "Not today" hides it until tomorrow. All of this is worked out on the device from the book itself.
- **Share to Daybook (Android).** With Daybook installed, it appears in the Share menu of any app. Share a Zepto
  or Swiggy screenshot and the cart check opens; share a CRED, Google Pay or PhonePe payment and the payment
  check opens; share a statement PDF and the statement check opens; share text
  (a GPay "Paid ₹340 to Swiggy") and it lands in the message box to send. iPhones do not let web apps receive
  shares, so on an iPhone save the screenshot and use the picture button.
- **Shortcuts.** Long-press the Daybook icon for *Speak*, *Type*, *Screenshot* and *Dashboard*. *Speak* starts
  listening straight away. On Android (Samsung included), long-press a shortcut and drag it onto the home
  screen to get it as its own one-tap icon.

There is no home-screen widget. Android widgets have to come from a native app, and Daybook is a web app; the
pinned shortcuts above are the nearest thing.

### Catching up from a bank statement

On the Dashboard, tap **Catch up from a statement** (early in the month the chat offers it too) and pick a bank
or credit card statement, as a PDF or CSV. Gemini lists the payments out; Daybook checks each one against the
book (same amount give or take 2%, logged up to 4 days before the bank's date or a day after; a cart logged item
by item counts as one payment) and shows:

- **Not in Daybook yet**, with new spending ticked. Transfers to your own accounts, cash withdrawals, credit card
  bill payments and investments are listed but left unticked, so they are not counted twice.
- **Already in Daybook**, folded away.

Tap **Add** and each ticked payment is logged on its own date. A category you have taught Daybook for that
name wins over Gemini's guess. Sending the same statement again finds what was added and offers nothing twice.

Banks usually lock emailed statements with a password. Daybook asks for it and opens the PDF on the device with
[PDF.js](https://mozilla.github.io/pdf.js/); the password is not sent anywhere or kept. The pages, not the file,
then go to Gemini. Like screenshots, the statement's contents are sent to Google with the Gemini key. Up to 12
pages and 14 MB are read at a time.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173 on this computer
npm test         # parser, totals, reports, sync and database schema tests
npm run build    # production build in dist/
```

## Database (Supabase)

The book is kept on the device, so the app opens and logs expenses with no connection. Connect a Supabase
project and it is also kept in Postgres there: backed up, and the same on every device you unlock with your passcode.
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
3. **Choose your passcode.** Rebuild (`npm run build`, or restart `npm run dev`) and open the app. The first
   time, it asks you to choose a passcode (at least 6 characters; digits bring up the number pad). Do this
   straight after creating the tables: until a passcode is chosen, whoever opens the app first could choose it.
   Once it is set, the database refuses to set up another.
4. **Unlock your other devices.** On each phone or computer, the app asks for the passcode once. The device
   stays unlocked after that; Settings → Sync → **Forget this device** disconnects it. Whatever is already on
   a device is uploaded the first time.

There is no email or login. Under the hood the passcode is the password of a single Supabase account
(`owner@daybook.invalid`, which no mail is ever sent to), so Supabase still checks it on the server and slows
down repeated wrong guesses, and row level security keeps every row to that account. Use 6 or more digits:
a short PIN can be guessed. You can switch off "Allow new users to sign up" (Authentication → Sign In /
Providers); Daybook never uses it.

Change the passcode under Settings → Sync on an unlocked device. Forgotten it? Run this in the project's SQL
editor with a new passcode, then enter that one in the app (devices already unlocked stay unlocked):

```sql
update auth.users
   set encrypted_password = extensions.crypt('your-new-passcode', extensions.gen_salt('bf'))
 where email = 'owner@daybook.invalid';
```

How syncing behaves:

- Changes upload a moment after you make them, and an open app checks for other devices' changes every
  minute, when it returns to the foreground, and when the connection comes back.
- If the same expense is changed on two devices, the one that uploads last wins.
- Deleting an expense marks it deleted in the database rather than removing the row, so other devices
  hear about it. "Erase everything" on an unlocked device does this everywhere. The database refuses
  real row deletions from the app's API for the same reason. Rows you delete yourself in the dashboard (or
  with SQL) disappear from every device too: each one compares its entries with the database when it opens,
  when it comes back to the front, once a minute while open, and on Sync now.
- To delete an entry in the app, tap the bin beside it, then the red Delete; or tap the entry and use Delete.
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
| `GEMINI_KEY` (optional) | the same value as in `.env`; the built-in key for reading screenshots and statements |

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
| `src/lib/gemini.ts` | Reads screenshots (a cart or a payment) with Gemini, trying the free models in turn. |
| `src/lib/cart.ts` | Turns a cart read from a screenshot into expenses (one for the order, or one per item). |
| `src/components/CartSheet.tsx` | The sheet for checking a cart before it is logged. |
| `src/lib/payment.ts`, `src/components/PaymentSheet.tsx` | A payment read from a receipt screenshot, and the sheet for checking it before it is logged. |
| `src/lib/habits.ts` | The one-tap entries and the "you usually log…" nudges, worked out from the book. |
| `src/lib/statement.ts`, `src/lib/statementReader.ts` | Checking a statement against the book; reading it with Gemini (and unlocking a locked PDF). |
| `src/components/StatementSheet.tsx` | The sheet for ticking which statement payments to add. |
| `public/share-target.js`, `src/lib/shared.ts` | Receiving what is shared to Daybook from other apps (Android). |
| `src/state/` | Stored data (`reducer.ts` holds every state change) and the chat logic. |
| `src/sync/` | Syncing with Supabase: `engine.ts` decides what goes up and comes down, `supabaseRemote.ts` talks to the database. |
| `supabase/migrations/` | The database schema: tables, row level security, and the trigger that timestamps changes. |
| `src/components/` | The three screens (chat, dashboard, reports) and the sheets. |
| `src/styles.css` | All styling, including the light and dark colour tokens. |

## Your data

Everything is kept in the browser's storage on the device. Unlocked with the passcode (see Database above), it
is also kept in your Supabase project, where only the passcode's account can read it.
Settings → **Save a backup** writes a JSON file you can restore later or on another phone.
An Anthropic API key, if you add one, stays on the device and is left out of backups; with a key set,
each message you send is sent to Anthropic to be read. With a Gemini key set, any screenshot you pick is shrunk
to a JPEG and sent to Google to be read; on the free tier Google may use it to improve its products. Screenshots
are not stored on the device or in the database; only the expenses you log are. Both keys stay on the device
and are left out of backups.
