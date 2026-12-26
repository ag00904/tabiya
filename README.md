# Tabiya

A website for learning chess openings from your own games. Anyone can use it: enter a chess.com
username, get the opening moves that cost you points, and follow a course built to fix them.

- **Game review.** Reads public chess.com games, checks the first 12 moves of each with Stockfish and finds the mistakes you repeat.
- **Your course.** Fixes those mistakes first, then repairs weak openings, fills gaps and deepens what already works.
- **23 written courses**, 159 lines, with notes on the idea behind the moves. Every line has been checked with Stockfish.
- **All openings.** 3,865 named lines in 141 openings, playable from either side.
- **Training.** Learn, practise from memory, drill, time trial and puzzles. Lines come back on a spaced repetition schedule (FSRS).
- **Analysis board** with Stockfish, named moves, playing on against the engine and saving lines to your own repertoire.
- **PGN import**, including lichess studies with variations and comments.
- **Google sign-in** (optional) to keep progress on every device.

There is no server to run. The engine works in the visitor's browser, and the site is a set of static files.

## Run it

```
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run build` | Builds the site into `dist` |
| `npm test` | Unit tests and course checks |
| `npm run test:e2e` | Drives the built site in Chrome |
| `npm run test:sync` | Tests sign-in and sync with the Firebase emulators (needs Java) |
| `npm run check:content` | Runs every course move through Stockfish |

## Publish on GitHub Pages

1. Make the repository public (Pages needs that on a free account).
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. In **Actions**, open **Test and deploy** and press **Run workflow**. Later pushes to `main` publish on their own.

## Turn on Google sign-in

The site works without this step, but the sign-in button stays hidden until it is done. The free Firebase plan is enough to start.

1. Create a project at <https://console.firebase.google.com>.
2. **Authentication > Sign-in method**: enable **Google**.
3. **Authentication > Settings > Authorized domains**: add your site's domain, for example `ag00904.github.io`.
4. **Firestore Database**: create a database, then paste `firestore.rules` into its **Rules** tab and publish.
5. **Project settings > Your apps**: add a web app and copy the `firebaseConfig` block.
6. On GitHub, **Settings > Secrets and variables > Actions > Variables**: add `FIREBASE_CONFIG` with that block as the value, then run the workflow again.

The config values identify the project and are not secret. `firestore.rules` is what keeps each person's data private.

## Linking chess.com

A visitor links a username once, and it stays with their Google account. Only public games are read.
Signing in with Google does not give access to a chess.com account. chess.com has its own login for
other sites, but each site has to [apply for it](https://www.chess.com/blog/CHESScom/chess-com-oauth-login-connected-board-application).
Until then anyone can link any username, which only shows data that is already public.

## Edit or add courses

Courses are plain text in `content/`. Notes go in braces after a move and are shared by every line that
passes through the same moves. A `?` on an opponent's move turns the rest of the line into a puzzle.

## Credits and licence

GPL-3.0-or-later. Uses [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0) and
[chessground](https://github.com/lichess-org/chessground) (GPL-3.0). Opening names come from
[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0). Not affiliated with chess.com.
