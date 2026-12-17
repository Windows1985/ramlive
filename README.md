# RamLive

A simple sports prediction game played with **free, worthless coins**. You can't buy coins, cash them out or win prizes.

- **Frontend:** Vite + React + TypeScript, HashRouter, deployed to GitHub Pages
- **Backend:** Supabase only (email/password auth plus Postgres with RLS)
- **Live URL:** https://windows1985.github.io/ramlive/

## How it works

- New users get 1,000 coins. A trigger on `auth.users` creates the profile and logs the transaction.
- The browser is treated as untrusted:
  - It can only **read** data, and RLS limits it to the user's own profile, bets and transactions.
  - Every write goes through a `SECURITY DEFINER` Postgres function: `place_bet`, `place_parlay`, `create_game`, `update_game`, `settle_game`, `void_game`, `adjust_balance` and the prop functions.
  - Each function sets `search_path = ''`. Execute is revoked from `public` and `anon` and granted to `authenticated` only. Every admin function checks the `admins` table itself.
- `place_bet` takes the user from `auth.uid()` and the real odds from the database:
  - It rejects the bet with `ODDS_CHANGED` (new odds in the error details) if the odds the user saw are stale.
  - It closes betting at `starts_at` using the database clock.
  - It locks the game row (shared) and the profile row (exclusive) to prevent double-spending.
  - It stores the odds on the bet.
- `settle_game` and `void_game` take a row lock on the game and require `status = 'scheduled'`. If two calls arrive at once, one succeeds and the other gets "already settled".
- A tie with no Draw outcome refunds every bet. Payouts are `floor(stake × odds)`.
- Every balance change writes a row to `transactions`, and `balance >= 0` is a CHECK constraint.

```
supabase/migrations/   schema, RLS and grants, functions, player props, parlays (apply in filename order)
supabase/tests/        local Postgres test suite (security + concurrency)
scripts/               live API attack test (non-admin, publishable key only)
src/                   React app
```

## 1. Supabase setup

The project **ramlive** (`bvzowtuuinpyucigcmdn`, eu-west-1) has already been created, and all migrations are applied.

To set up a fresh project instead:

1. Create a project at https://supabase.com/dashboard.
2. Open **SQL Editor** and run each file in `supabase/migrations/` in filename order. Alternatively, with the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`.
3. Put the new project's URL and publishable key in `.env.production` (see section 3).

### Auth settings (Dashboard > Authentication)

- **Sign In / Providers > Email:** enabled. "Confirm email" is on by default.
- **Emails (SMTP):** Supabase's built-in email service only sends to addresses in your Supabase organization's team, and at a very low hourly rate. To let other people sign up, either:
  - set up **custom SMTP** (Authentication > Emails > SMTP settings), or
  - turn **off** "Confirm email". Accounts then work immediately, but email addresses aren't verified.

## 2. Auth redirect URLs

The confirmation link redirects back to the app with `?code=…` (PKCE flow), which doesn't clash with HashRouter's `#/` routes.

Go to **Authentication > URL Configuration** and set:

| Setting | Value |
| --- | --- |
| Site URL | `https://windows1985.github.io/ramlive/` |
| Redirect URLs | `https://windows1985.github.io/ramlive/`<br>`http://localhost:5173/ramlive/` (local dev) |

If someone opens the link in a different browser from the one they signed up in, their email is still confirmed. The app then asks them to log in.

## 3. Environment variables

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://bvzowtuuinpyucigcmdn.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (Dashboard > Project Settings > API Keys) |

Both values are public by design: they ship to every browser, and RLS plus the functions do the protecting. That's why they're committed in `.env.production`, which the GitHub Actions build uses.

**Never** put the secret / `service_role` key in a `VITE_` variable, `.env.production` or anywhere in this repo. The app never needs it.

For local development:

```bash
cp .env.production .env.local
npm install
npm run dev        # http://localhost:5173/ramlive/
```

## 4. GitHub Pages deployment

`.github/workflows/deploy.yml` builds and deploys on every push to `main`.

One-time setup:

1. Go to **GitHub > repo Settings > Pages > Build and deployment > Source** and choose **GitHub Actions**.
2. Push to `main`, or re-run the workflow from the **Actions** tab.

The Vite `base` is `/ramlive/` (see `vite.config.ts`). If you rename the repo, change it there and update the URLs in section 2.

## Setting odds (admin)

When adding or editing a game you can enter odds two ways:

- **Win %** (the default for new games): type each team's chance of winning. The last outcome is filled in automatically so the total is 100%. Odds are calculated as `100 ÷ chance`, so 60% gives 1.67, 50% gives 2.00 and 25% gives 4.00.
- **Odds**: type exact decimal odds, for example copied from a sportsbook. Each outcome's implied chance and the overall total are shown as you type. The edit form opens in this mode, so saving without changes keeps the odds exactly as they were.

Players see each team's chance next to its odds. The bet slip shows what they get back and the profit.

## Player props (admin)

Each game can have player props in the form **"Player: N+ stat"** (for example "J. Smith: 10+ rebounds") with **Yes / No** outcomes. Yes wins when the player's final stat is N or more. The number is a whole number, so a prop can't tie.

- **Add:** on a game card in Admin, under *Player props*, click **Add prop** (only before the game starts). Enter the player, the stat (free text, with suggestions) and the number, then set the chances with the same Win % / Odds editor.
- **Edit odds:** before the game starts. Existing bets keep their odds.
- **Settle:** after the game starts, click **Enter stat** and type the player's final number. Settling the game's score doesn't settle its props: a game stays under *Needs result* until every prop is settled or voided.
- **Void a prop:** refunds every bet on that prop. Voiding the whole game refunds its props too.

The database enforces the same rules as for the winner market:

- `create_prop`, `update_prop`, `settle_prop` and `void_prop` all check the `admins` table.
- Betting closes at the start time, by the database clock.
- Bets with stale odds are rejected.
- Rows are locked while bets are placed.
- Each prop can be settled or voided only once.

## Parlays

On the Games page, switch to **Parlay** and tap 2 to 8 results. Each pick can be a game winner or a player prop. Every pick must win, and the odds multiply: 2x and 1.5x make 3x.

- Only one pick per market is allowed. Tapping the other team, or the other side of a prop, swaps the pick.
- A game winner and a prop from the same game can go in the same parlay.
- Combined odds are capped at 1000x.
- On mobile, picks collect in a bar above the bottom nav; tap **Review** to open the slip. On desktop the slip stays in the side panel.

`place_parlay(outcome_ids, seen_odds, stake)` follows the same rules as `place_bet`:

- It checks every pick against the database.
- It rejects the parlay with `ODDS_CHANGED` if any pick's odds are stale. The error details hold the current odds as JSON (outcome id → odds).
- Each pick must be in an open game (database clock) and, for props, an open prop.
- It locks games, then props, then the profile.
- It stores each pick's odds.

Settling works automatically: `settle_game`, `void_game`, `settle_prop` and `void_prop` also resolve parlay picks.

- A parlay loses as soon as one pick loses.
- A voided or refunded pick (including a tie with no Draw) counts as 1x, so the parlay pays on the remaining picks.
- If every pick is refunded, the stake is refunded.
- Payout is `floor(stake × product of the winning picks' odds)`.
- Settlement functions take one advisory lock, so they run one at a time. This means a parlay is paid exactly once, with no deadlocks.

## Feedback, sound and the results reveal

Everything is built in: CSS, the Web Animations API, a small canvas confetti system and sounds generated with Web Audio. There are no new dependencies and no audio files.

- **Taps:** buttons squash on tap, and odds that move flash green (▲) or red (▼).
- **Parlays:** each pick flies into the parlay bar with a chime that climbs in pitch. The bar glows more the more picks it holds.
- **Placing a bet:** coins fly out of your balance, the header rolls down, and the slip stamps "Bet placed".
- **Results reveal:** when a bet settles, the next visit opens a pack-style reveal. The card charges up, then flips.
  - Winning cards leak light beams just before they flip.
  - The size of the celebration depends on the win: parlays and odds of 5x or more get gold confetti and a flash.
  - **Collect** sends coins into the header balance, which counts up.
  - Winnings stay out of the header balance until they are revealed. **Skip · reveal all** clears the queue at once.
  - Losses flip quietly. Nothing celebrates a loss.
- **First visit on a device:** earlier results are marked as seen, so nobody gets a flood of old reveals.
- **Sound:** the speaker button in the header mutes it. The choice is remembered on that device.
- **Vibration:** phones that support it vibrate on key moments.
- **Reduced motion:** with *prefers-reduced-motion*, all movement is removed but colour feedback stays.

## 5. Make your account the first admin

Sign up in the app first. Then, in **Supabase > SQL Editor** (which runs as the database owner, so it bypasses RLS), run:

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'you@example.com';

-- check
select p.username, u.email from public.admins a
join public.profiles p on p.id = a.user_id
join auth.users u on u.id = a.user_id;
```

Log out and back in, or reload the page, and the **Admin** tab appears. Further admins are added the same way. There's deliberately no client-side way to grant admin.

## Testing

**Database tests (local Postgres; Supabase's `auth` schema and roles are stubbed):**

```bash
npm run test:db     # needs psql/createdb as a Postgres superuser
```

These cover:

- the signup trigger and duplicate usernames
- anon access
- direct table writes
- non-admins calling every admin function
- negative, zero and over-balance stakes
- changed odds
- bets after the start time
- settlement and double settlement
- ties with and without Draw
- voids
- balance adjustments
- player props and parlays: validation, RLS, wins, early losses, void picks, full refunds
- the ledger invariant

The concurrency tests use real parallel sessions:

- 10 simultaneous bets against a 1,000-coin balance
- two simultaneous `settle_game` calls
- 8 simultaneous parlays against a 1,000-coin balance, then racing settlements of both games (each parlay is paid once)
- `void_game` and `settle_game` racing each other

**Live API attack test.** This runs against the real project with only the publishable key. Give it a **non-admin** account:

```bash
node scripts/live-attack-test.mjs user@example.com 'password'
```

If an open game exists, it also tries bad stakes, fake odds and 10 simultaneous bets.
