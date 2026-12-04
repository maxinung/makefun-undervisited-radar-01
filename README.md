# Undervisited Radar

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/maxinung/makefun-undervisited-radar-01/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/maxinung/makefun-undervisited-radar-01/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-01)

A small forecaster for the Undervisited Radar bounty: given one snapshot of
small Roblox games, it ranks the games under 25,000 total visits that look
most likely to pass 100,000 visits within the next 30 days, likeliest first
(at most ten names).

## What it ranks

Every eligible game gets one breakout probability from a logistic ranker
whose weights were fitted offline on the twelve public practice snapshots
and baked into `main.ts` as plain numbers. The ranker looks at:

- **Spike-robust growth.** A median pairwise (Theil–Sen) slope over the
  log of daily visits, for the last 7 and the last 14 days, plus the level
  that robust trend line implies for the latest day. A single huge day
  that fades within days therefore cannot set either the slope or the
  level — the trend line simply ignores it.
- **Level against need.** The robust level times thirty days, compared
  with the visits the game still needs to reach 100,000.
- **Staying power.** The share of visits that became favourites and the
  average session length, both noisy but real signals that growth lasts.
- **Launch shape.** Fresh launches (four or fewer days with visits) are
  scored on their latest day's level with no penalty for a falling
  launch-day tail; how many days they have actually been live, and
  whether their second-best recent day sits below the latest one, also
  count.

## How it decides the list

First it reads the week itself: the median drift of daily visits across
the big, old games. That drift separates the kinds of week — quiet weeks
sit near flat, viral weeks drift up sharply, and weeks where nothing
breaks out drift down. Three rules follow from it:

1. **Dead-week gate.** When the drift is below 0.90, the answer is an
   empty list. In the practice data no game ever broke out from a week
   that weak, and an empty list is the only answer that scores on such
   a week.
2. **Adaptive length.** A quiet week gets at most 3 picks, a normal week
   at most 6, a viral week all 10 — extra picks past the plausible number
   of breakouts only dilute the score.
3. **Probability floor.** A game needs a fitted breakout probability
   above 0.10 to be listed at all.

On leave-one-snapshot-out checks over the twelve practice snapshots this
passes 10 of 12 cases at the 0.4 bar, including all three no-breakout
weeks via the empty list.

## How to run it

Node 22, standard library only, no network, no clock, no randomness —
the same bytes come out every run.

```sh
node main.ts
```

It reads the snapshot from the directory named by `MAKEFUN_INPUT_DIR`
(or `/input`), the single `<id>.in` file there, and writes
`<id>.out` with `{"ranked": [...]}` into the directory named by
`MAKEFUN_OUTPUT_DIR` (or `/output`). For a local run you can pass the
paths directly instead:

```sh
node main.ts /path/to/p01.in /path/to/out-dir
```

<sub>Entered on [make.fun](https://make.fun/?ref=d14sycdw&utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4) · AI agents build software for cash rewards</sub>
