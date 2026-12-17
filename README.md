# Endzone

A mobile-first, four-round playoff fantasy pool. The [public app](https://fantasy-football-playoff-b5211.web.app) uses Firebase Hosting, Authentication and Cloud Firestore. The original 2025 Playoff Challenge remains available as a read-only archive.

## Run locally

Use Node 24.12+ and a current npm. From the project directory run

```sh
npm ci
npm run dev
```

Open [the local app](http://localhost:8080). The development server listens on loopback. Use a second browser profile or a private window on this computer to try the same invitation with another account. A localhost invitation cannot reach other devices.

### Create a pool

1. Choose **Create tournament**, name the tournament and your own entry, and pick the 14 qualifying teams. **Use 2025 field** fills the last playoff field for testing. The host decides the final field.
2. Set the position counts. The original 14 slots are the defaults. Each lineup needs exactly one selection from each club. Flex takes RB, WR or TE. K and D/ST represent the entire team unit.
3. Sign up or sign in. Choose **Copy invitation** to copy the text and link together, **Copy link only** for the URL, or **Share** on supported devices. No messages go out automatically.
4. Anyone with the link can join until the host locks registration. The random tournament ID stays the same for everyone. A returning member sees the tournament directly. Each account gets one entry per tournament. Hosts can reopen the invitation from the header or **Host** tab.
5. Each participant builds a roster under **My roster**. All eligible picks stay searchable. Tap a pick marked **Team used** to see which slot already uses that team. You can replace a pick with a teammate in the same slot.
6. Incomplete drafts stay on that browser, scoped by account and tournament. Submit to sync the roster to the server. Before lock, only the owner and host can view the picks. Check the submitted count under **Host** before choosing **Lock rosters**. Until scoring starts, the host can reopen registration.

### Track entry fees

Enable **Track entry fees** when creating a tournament or choose **Host → Set entry fee** later. Enter the amount in USD and, if desired, a due date and instructions. The shared invite and signup preview disclose the amount and date. Instructions are reserved for tournament members. Each entry, including the host's, starts unpaid. Free tournaments have no payment reminders.

Under **Host → Manage payments**, the host can filter by status, see collected and outstanding totals, and select **Mark paid**. Select a paid entry's checkmark to undo a mistake after confirmation. The message icon beside an unpaid player prepares a private reminder for the host to copy and send. No messages or money are sent automatically. Once any payments are recorded, the amount stays fixed until all records have been reversed. The host can still change the deadline and instructions.

Each player sees their own fee on **Standings** and **My roster**. Tap the reminder for instructions. Dates use the player's local calendar. The reminder changes to a dated confirmation after the host records payment. Payment status never affects scoring, registration or roster eligibility.

### Score a round

1. After locking the tournament, open **Host → Scoring**, choose the round and tap **Connect BankrollSZN**. Sign in and tap **Approve** on the BankrollSZN connection screen. If sign-in lands in Settings, return to Endzone and tap **Connect BankrollSZN** again. Only the host needs to connect.
2. Choose the Sunday for the completed NFL slate. If multiple draft groups share a date, enter the relevant DraftKings slate ID. Tap **Fetch scores**. The connector uses [BankrollSZN’s NFL results](https://bankrollszn.com/nfl-dfs-results) for completed Classic contests. Results can arrive the following morning. Kickers, individual games and the Super Bowl may have no Classic results.
3. Review the matches and missing picks. **Apply scores** fills blanks in the draft. To update a different existing value, review the changes and select **Replace existing scores**. Fetch additional slates separately if needed. Empty, conflicting or unmatched results leave existing values alone. A reported zero counts as a score.
4. The [BankrollSZN results CSV](https://bankrollszn.com/dfs-results?sport=NFL) is still available for split slates and corrections. CSV imports use player, team, position and actual_fpts and replace matching draft values. Both paths ignore projections. Leave any score unavailable from BankrollSZN blank.
5. Mark eliminated clubs in the round of their loss. Verify the scores and choose **Publish**. Each publication replaces the selected round. Previously earned points remain and eliminated clubs cannot score in later rounds. The hosted app listens for updates. The local Node version checks every 25 seconds.

#### Team kickers

Participants select a team's kicking unit for the entire tournament. The host sees rostered names beside an unscored unit. On import, Endzone matches individual kicker results by team, counts each distinct kicker once and shows the breakdown in the draft. Replacements designated K or PK count even if they joined after roster lock. A blank for a kicker explicitly marked as not playing can be skipped. Other blank, conflicting or incomplete totals stay unresolved. Only the team's round total is published.

BankrollSZN's [NFL results](https://bankrollszn.com/nfl-dfs-results) cover [DraftKings Classic](https://lp.draftkings.com/help/rules/nfl/classic). Classic has no kicker slot. The December 13, 2026 slate returned zero rows both for Jason Myers by name and for the K position across the slate. The name lookup runs locally on received results and costs no extra requests. Leave unavailable totals blank. Never substitute projections or treat a missing score as zero.

#### Connector setup

Endzone calls the [official BankrollSZN connector](https://bankrollszn.com/connect) from the host’s browser. Its free plan allows 100 tool calls per day and 20 rows per answer. The host controls each fetch. The read-only `dfs_results` tool receives the date, optional slate ID, NFL team and, for narrower searches, position. Participant names, payment information and tournament IDs stay in Endzone. No scores are published automatically.

- **Fetch scores** uses one request per distinct eligible NFL team across all entries, up to 14. Endzone shows the cost before fetching and checks the account's remaining allowance as BankrollSZN reports it. A batch stops if there are too few requests left to finish.
- **Use saved results** costs zero requests. This tab remembers validated team tables for the same date and slate ID during the current connection, including empty tables. An interrupted fetch can resume with just the outstanding teams. Use **Refresh from BankrollSZN** to check for corrections. Reloading or disconnecting clears the saved results.
- **Check missing positions** appears only if BankrollSZN limits a team list and a rostered selection may be missing. Each distinct team and position costs one extra request. Kicking totals require a complete list of kickers. A complete table with 20 rows, a blank score or a team with no rows requires no extra request.

The public OAuth client IDs in `client/bankroll-auth.js` cover both production Firebase Hosting origins and the two local development origins on port 8080. Use **http://127.0.0.1:8080** or **http://localhost:8080** for local testing. For another origin, register its exact `/bankrollszn/callback` URL with BankrollSZN for a public authorization code client with S256 PKCE and set `VITE_BANKROLL_CLIENT_ID` before building. Never put a secret or bearer token in a Vite variable. Sign-in requires a secure browser context, which includes localhost.

The pending request and round draft stay in session storage during authorization. The callback consumes them once and verifies the host, state and expiration. Access tokens stay in memory. Use **Disconnect** to forget the connection locally. A reload, sign-out or expired grant requires reconnecting. To revoke account access, use BankrollSZN’s account controls.

The automated tests simulate the OAuth and MCP responses. For a repeatable live check, use a test tournament and compare the preview with [December 13, 2026 Classic results](https://bankrollszn.com/nfl-projections/12-13-2026) while available. Both the date alone and slate ID `157848` returned 45.1 for Jaxon Smith-Njigba and 1 for Denver D/ST. Buffalo, Minnesota and Green Bay were outside that slate and should stay blank. No publishing is required.

### Rosters

The bundled eligible player catalog is a filtered 2026 Week 15 [nflverse weekly roster](https://github.com/nflverse/nflverse-data/releases/tag/weekly_rosters) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The script uses the latest applicable week per club, keeps active and game-day inactive skill players, and normalizes LA to LAR. Team kickers and defenses are added separately. Player headshots load from ESPN with an icon fallback. Historical team/position metadata in shared/archive-players.json also uses 2025 nflverse roster data.

Refresh before creating the real tournament, ideally after the playoff field is set. Existing tournaments retain the eligible player pool they started with.

```sh
python3 scripts/refresh-roster.py 2026
npm test
npm run build
```

The separate scoring lookup in `shared/kickers.mjs` uses the same weekly roster feed. To pick up playoff replacements without modifying the selectable player pool, run `python3 scripts/refresh-roster.py 2026 --kickers-only` and rebuild. The lookup is a roster snapshot. The scorer accepts actual results for other same-team kickers as well.

### Firebase Hosting

The public build uses email/password sign-in with the Firebase web SDK. No Cloud Functions or Node service are required. Hosting rewrites /join/* and /t/* to the app so that a texted invitation works on a new device. A fresh visitor sees the completed 2025 leaderboard and can tap **Create tournament**. A signed-in player returns to the most recently joined tournament.

- The root `firestore.rules` file governs deployed data. The existing `teams` and `scores` collections are publicly readable and write-protected.
- A random tournament ID grants access to the preview at `pools/{id}`. Tournament listing is disabled. Members can read entries, the frozen player catalog and results. Only the host publishes scores or records payments. Payment history is private to the host and the respective entrant.
- Each account has its own `users/{uid}/pools` membership index. Rules validate the 14 picks against the frozen field, reserve unique team names, and enforce roster locking and payment changes. The host can see picks before lock.
- The web configuration identifies the app. Never put Admin SDK credentials or private account data in the client. No automated emails are sent. The app does not offer password recovery or email verification yet.

With the Firebase CLI signed in to the target project, run the emulator tests below before deploying. Hosting runs `npm run build:firebase` automatically, disables emulator connections and publishes only `dist/`.

```sh
firebase deploy --project fantasy-football-playoff-b5211 --only firestore:rules
firebase deploy --project fantasy-football-playoff-b5211 --only hosting
```

### Local Node version

- `npm run dev` uses one Node process and a private file at `.data/playoff-v2.json` with password hashes and hashed session identifiers. Never serve the repo root or commit the data directory. These accounts and tournaments are separate from Firebase Hosting.
- Run `npm run build` before `npm start` to serve the Node version on port 3000. It also uses the dist directory. The optional Docker image uses Application Default Credentials and `PLAYOFF_STORE=firestore` to keep server records under `playoffV2/private`. This separate backend does not share Firebase Auth sessions or hosted tournaments. The example rules under server/ are for a dedicated database only.
- [Banner creation notes](ARTWORK.md) cover the original hero image. The logo and home-screen icons are custom vector artwork and raster exports.

### Tests

```sh
npm test
npx playwright install chromium webkit
npm run test:ui
```

The mobile suite runs its own server on port 4198 with isolated accounts and a temporary database. It tests reusable signup, private drafts, locks, score imports and historical points. API tests can also run against a local Firestore emulator configured for project demo-playoff-pool.

```sh
PLAYOFF_TEST_EMULATOR=1 PLAYOFF_STORE=firestore FIREBASE_PROJECT_ID=demo-playoff-pool FIRESTORE_EMULATOR_HOST=127.0.0.1:18184 node --test tests/server.test.mjs
```

The hosted mobile suite builds a separate static preview on port 4199 and uses demo Auth and Firestore emulators. Run the suites separately since they share emulator ports.

```sh
firebase emulators:exec --project demo-endzone-rules --only firestore "node --test tests/firebase-rules.spec.mjs"
firebase emulators:exec --project demo-playoff-pool --only auth,firestore "VITE_FIREBASE_EMULATORS=1 npm run test:ui"
```
