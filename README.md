# Tabiya

A website for learning chess openings from your own games. Anyone can use it: enter a chess.com
username, get the opening moves that cost you points, and follow a course built to fix them.

- **Game review.** Goes through one game with the full-strength Stockfish 19: accuracy for both players, every move rated from
  brilliant to blunder, what was better and why, and a graph of the winning chances.
  Moves tried on the board are rated and explained the same way. Games come from a chess.com or lichess username, a lichess link or a PGN.
  lichess shares a player's full game list only with people signed in to lichess, so there is a **Connect lichess** button; it needs no set-up.
- **Opening check.** Reads public chess.com games, checks the first 12 moves of each with Stockfish and finds the mistakes you repeat.
- **Your course.** Fixes those mistakes first, then repairs weak openings, fills gaps and deepens what already works.
- **31 courses, 1,532 lines.** Each line stops where the opening is over, usually between move 7 and 12, and ends with a plan. You learn the lines that come up most first. They cover the replies people really play, and every move of both sides comes with the idea behind it.
- **All openings.** 3,865 named lines in 141 openings, played on until the opening is over, with explanations, from either side.
- **Training.** Learn, practise from memory, best moves, drill, time trial and puzzles. Best moves does not say which line you are in: any good move is right, also one that no line continues from, and every answer is explained. Lines come back on a spaced repetition schedule (FSRS).
- **Play a game.** A whole game from any opening. The opponent picks replies as often as people play them (`public/data/popular.json`), then Stockfish takes over and errs as much as the chosen level allows. It ends with a verdict on the opening and a link to the full review.
- **Trouble spots.** Every position missed in training is kept and asked again on its own, until it is found in two rounds.
- **Analysis board** with Stockfish, named moves, playing on against the engine and saving lines to your own repertoire.
- **On the phone.** The main pages sit at the bottom of the screen. The site can be installed like an app, and what has been opened once also works offline (`public/sw.js`).
- **PGN import and export**, including lichess studies with variations and comments.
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
| `npm run check:content` | Rechecks every taught move with a native Stockfish |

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

- `content/white.txt` and `content/black.txt` hold the written lines of each course. Notes go in braces after a move and are
  shared by every line that passes through the same moves. A `?` on an opponent's move turns the rest of the line into a puzzle.
- A line starting with `~` under the moves is the plan shown when the line ends. Without one it is made from the board.
- `content/names.txt` names the replies the scripts add, and `content/choices.txt` overrides the answers they pick.
- `content/notes.txt` holds the ideas behind common positions, one per line, used by every course and opening that reaches them.
- `generated/` holds what the scripts below make out of those files. The site is built from it, so run them after each edit.

The scripts grow the written lines into full repertoires. They take the replies from `data/popular.json` (how often each move was
played in about 138,000 public chess.com games, without names), pick answers that a deep Stockfish search agrees with, and
explain each move from the board and the engine's plan. A line ends where the
opening does: few games still follow one path, nothing is being exchanged and your pieces are out. Common replies get longer
lines, and replies seen in fewer than 1 in 250 games of the opening are left out. They need a native Stockfish (`apt install stockfish`, or set `STOCKFISH`
to its path). Searches are cached in `CACHE`, so a second run is quick.

```
mkdir -p .cache
for i in 0 1 2 3; do CACHE=.cache node scripts/extend-courses.mjs data/popular.json $i/4 & done; wait
for i in 0 1 2 3; do CACHE=.cache node scripts/extend-openings.mjs data/popular.json $i/4 & done; wait
npm run data
npm run check:content
```

To rewrite only the notes, and keep every line as it is, run `write-notes.mjs` the same way as the two scripts above.

## Engines

The site ships two builds of Stockfish 19. The small one (2 MB) runs the lessons, the opening check and the analysis board.
The full one (95 MB) is downloaded the first time someone reviews a game, kept in the browser and shared by up to four workers,
each on its own position. Phones start with the small one, because the full one needs a lot of memory. Moves are rated in
`src/rate.mjs` by the winning chances they lose, on the curve lichess uses, and accuracy follows the lichess formula.

## Credits and licence

GPL-3.0-or-later. The sounds are the site's own, computed in `src/sounds.mjs`. Uses [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0) and
[chessground](https://github.com/lichess-org/chessground) (GPL-3.0). Opening names come from
[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0). Not affiliated with chess.com.
