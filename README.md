# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/wangyh183-cyber/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/wangyh183-cyber/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a complete browser app in which autonomous bot strategies compete
in replayable duels. Developers use it to watch a duel, replay a loss move by
move, and compare two versions of their own bot on identical tasks.

It is made of static files, runs in desktop Chrome from its own files with no
network request, and needs no build step.

## Run it

Open `game/index.html` in Chrome (double-click it, or `File → Open`). That is
all — no server, no install, no network.

The entrypoint `main.ts` (Node 22) writes the deliverables to `/output`:

```sh
node main.ts            # writes /output/game/, /output/screenshots/, /output/dossier.json
```

For a local dry run, set the output directory:
`MAKEFUN_OUTPUT_DIR=/tmp/botarena-out node main.ts` (a first CLI argument
also works). `main.ts` writes `dossier.json` with `buildDossier` from
`vendor/makefun-game.ts`, the make.fun game library copied byte for byte
from the official kit starter.

Run the engine tests (rules, determinism, leaderboard, comparison):

```sh
node --test tests/engine.test.mjs
```

## The first discipline: sealed-bid delivery orders

- A duel has exactly **30 delivery orders**. Each order needs **1–5 capacity
  units** and has a **price ceiling of 8–28 points**.
- Each bot starts every leg with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their own
  remaining capacity. Each bot submits one hidden integer bid, or passes.
- A bid is valid only if it is **above the bot's cost (3 points per capacity
  unit)**, **not above the price ceiling**, and the bot has enough capacity
  left. Anything else counts as a pass, and the log says why.
- The **lowest valid bid wins** the order. On equal bids a fixed seat priority
  decides (seat 0).
- The winner spends the capacity and earns its own bid minus its cost.
- Every order sequence is played **twice with the seats swapped**. The higher
  total score wins the duel; equal totals are a draw.

## Built-in bots

Six deterministic reference bots ship with the app:

| Bot | Behaviour |
| --- | --- |
| **Sprint** | Bids low (cost + 1–2) to win volume; thin margins, burns capacity fast. |
| **Marge** | Bids for margin (~78% of ceiling); passes orders paying under 2 profit per unit. |
| **Taktik v1** | Adapts to remaining capacity and orders left; prices capacity scarcity, spends down in the endgame. |
| **Taktik v2** | Taktik tuned: size-aware scarcity pricing, profit floor, sharper endgame. Diff it against v1 in Version Comparison. |
| **Zufall-fix** | Seeded pseudo-random bids (and occasional passes); replays identically. |
| **Sparfuchs** | Hoards capacity for rich orders (≥ 2.6 profit per unit), then bids two under the ceiling. |

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play the duel order
   by order with both bids, the winner, capacity left and running score
   visible; play, pause, step forward and back, scrub the progress slider,
   change speed, click any order to jump to it.
2. **Replay** — open any finished duel from its seed (and the two bots) and
   step through every order; each order shows why it was won or lost. The seed
   and a short hash of the duel log are shown and verified.
3. **Leaderboard** — round-robin of all built-in bots (each pair, both seat
   orders), with wins, draws, losses, league points (3 per win, 1 per draw)
   and average score. Click a match to open its replay.
4. **Version comparison** — run bot version X and version Y against the same
   three opponents on the same seeds, see the difference, and list the orders
   where the result changed.
5. **Developer page** — the bot interface, plus JSON export and import of a
   full duel log (imports are hash-verified and replay-checked).

Deep links work too, e.g. `game/index.html#replay?seed=arena-42&a=taktik-v2&b=sparfuchs&step=41`.

## Determinism

The same seed and the same two bots always produce exactly the same duel log.
Order generation and every bot's random stream are derived from the seed, and
the replay screen shows the seed plus a short hash of the log so a replay can
be checked against the original at a glance.

## The bot interface

A bot is a JavaScript object with a `bid(state)` function. It receives exactly
what a bot may see and returns an integer bid, or `null` to pass:

```js
const myBot = {
  id: "my-bot",
  name: "My Bot",
  tagline: "What it tries to do",
  description: "How it decides.",
  bid(state) {
    const { order, capacity, ordersLeft } = state;
    if (capacity < order.size) return null;      // pass
    // cost is 3 per unit; a valid bid is an integer
    // above order.cost and not above order.ceiling.
    return order.cost + 2;
  },
};
```

Visible state:

| Field | Meaning |
| --- | --- |
| `state.order` | `{ index, size, ceiling, cost }` — size 1–5, ceiling 8–28, cost = 3 × size |
| `state.capacity` | Your remaining capacity this leg (starts at 24) |
| `state.score` | Your score so far this leg |
| `state.ordersLeft` | Orders remaining in this leg, including this one |
| `state.seat` / `state.leg` | Your seat (0 wins bid ties) and leg (0 or 1; seats swap in leg 2) |
| `state.random()` | Deterministic pseudo-random stream seeded by the duel — use it instead of `Math.random()` so replays stay identical |

## Add a bot

1. Open `game/engine.js` and add your bot object to the `BOTS` array.
2. Keep it deterministic: no `Math.random()`, no clock, no network — use
   `state.random()`.
3. Reload `game/index.html`. Your bot appears in every picker, the
   leaderboard, and version comparison automatically.
4. Run `node --test tests/engine.test.mjs` to check the engine still passes its rule and
   determinism tests.

## Layout

```
game/index.html   the app shell (open this)
game/engine.js    pure deterministic engine: orders, bots, duels, logs,
                  leaderboard, version comparison (also runs in Node)
game/app.js       UI rendering and controls
game/styles.css   styling
main.ts           Node 22 entrypoint: writes game/, screenshots/ and
                  dossier.json (via vendor/makefun-game.ts) to /output
vendor/           makefun-game.ts from the official kit starter, unchanged
screenshots/      the four app screenshots (1280 px wide JPEGs)
tests/            engine tests (node --test tests/engine.test.mjs)
```

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
