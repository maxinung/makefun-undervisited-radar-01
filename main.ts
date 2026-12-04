// Undervisited Radar: rank the Roblox games likeliest to pass 100,000 total
// visits within 30 days of the snapshot, among games under 25,000 visits.
//
// Method: a logistic ranker fitted offline on the 12 public practice
// snapshots (features below, weights baked in as literals). Each game is
// scored by its spike-robust growth, its recent level against the visits it
// still needs, its staying-power signals (favourite share, session length),
// and the platform-wide drift of the week. A dead-week gate outputs an
// empty list when the established games are shrinking, and the list length
// adapts to the week type (quiet / normal / viral) inferred from that drift.
//
// Deterministic: standard library only, no clock, no randomness, no network.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// Logistic weights fitted on the 12 practice snapshots (leave-one-snapshot-out
// check: 10 of 12 practice cases pass at 0.4, dead weeks 3 of 3).
// Features, in order:
//  0 log robust level, 1 recent log-slope (7d), 2 log-slope (14d),
//  3 log(level*30 / visits still needed), 4 log favourite share,
//  5 session minutes, 6 log days since release, 7 spike size,
//  8 log(last-3-day mean / last-7-day mean), 9 log week drift,
//  10 young-launch flag, 11 log total visits, 12 log active days,
//  13 log(second-best recent day / level), 14 recent-minus-overall slope.
const MU = [4.605779, 0.010143, 0.014659, -3.440006, -3.113842, 13.89871, 3.572775, 0.975493, 0.087406, -0.003951, 0.127312, 8.059432, 2.353294, 0.186476, -0.002632];
const SD = [1.53307, 0.113677, 0.078497, 1.5611, 0.599943, 7.748136, 1.581743, 1.549645, 0.399649, 0.129988, 0.333322, 1.316321, 0.62198, 0.423952, 0.080215];
const W = [0.872261, 0.229878, 0.307953, 0.84006, 0.673833, 0.182798, 0.058716, -0.252599, 0.437984, 0.82827, -0.128959, 0.059971, -0.088707, -0.440274, -0.150521];
const B = -4.667442;

const DEAD_DRIFT = 0.9; // big-game median drift below this: nothing breaks out
const PICK_PROB = 0.1; // minimum breakout probability to list a game

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function sum(xs: number[]): number {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}

// Median pairwise slope of (x, y) points: one wild day cannot move it.
function theilSen(xs: number[], ys: number[]): number {
  const slopes: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      if (xs[j] !== xs[i]) slopes.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
    }
  }
  return median(slopes);
}

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

// Platform drift: median last-half / first-half daily ratio over the big,
// old games. Quiet weeks sit near 0.92-1.01, viral weeks above 1.2, weeks
// where nothing breaks out below 0.87.
function weekRatio(games: Game[]): number {
  let big = games.filter((g) => g.visits >= 25000 && g.days_since_release >= 60);
  if (big.length < 10) big = games.filter((g) => g.visits >= 25000);
  if (big.length === 0) return 1;
  const ratios: number[] = [];
  for (const g of big) {
    const d = g.daily_visits;
    const n = d.length;
    if (n === 0) continue;
    const h = n >> 1;
    const a = sum(d.slice(0, h)) / Math.max(1, h);
    const b = sum(d.slice(h)) / Math.max(1, n - h);
    if (a > 0) ratios.push(b / a);
  }
  return ratios.length === 0 ? 1 : median(ratios);
}

function features(g: Game, wr: number): number[] {
  const d = g.daily_visits;
  const n = d.length;
  const nz: number[] = [];
  for (let i = 0; i < n; i++) if (d[i] > 0) nz.push(i);
  const visits = g.visits;
  const need = 100000 - visits;
  const fav = g.favorites / Math.max(1, visits);
  const young = nz.length <= 4;

  // Robust log-linear trend over the days with visits: slope plus the level
  // the trend implies for the last day. A one-day spike decays within days,
  // so it must not set the level; the trend line ignores it.
  let s14 = 0;
  let level = 0;
  if (nz.length >= 2) {
    const xs = nz;
    const ys = nz.map((i) => Math.log(d[i] + 1));
    s14 = theilSen(xs, ys);
    const inter = median(ys.map((y, k) => y - s14 * xs[k]));
    level = Math.exp(inter + s14 * (n - 1)) - 1;
  } else if (nz.length === 1) {
    level = d[nz[0]];
  }
  // Recent (last 7 days) slope, same robust fit.
  let s7 = 0;
  const recent = nz.filter((i) => i >= n - 7);
  if (recent.length >= 2) {
    s7 = theilSen(recent, recent.map((i) => Math.log(d[i] + 1)));
  }
  if (young) {
    // A fresh launch has no slope history: never let a falling launch-day
    // tail count against it, and score its last day's level as-is.
    s7 = Math.max(0, s7);
    s14 = Math.max(0, s14);
    level = nz.length === 0 ? 0 : d[nz[nz.length - 1]];
  } else {
    level = Math.max(1, level);
  }

  const last7 = d.slice(Math.max(0, n - 7));
  const med7 = median(last7);
  const spike = Math.log(Math.max(...last7, 0) + 1) - Math.log(Math.max(1, med7) + 1);
  const last3 = n >= 3 ? sum(d.slice(n - 3)) / 3 : level;
  const last7mean = sum(last7) / Math.max(1, Math.min(7, n));
  const lastNz = nz.slice(-5).map((i) => d[i]).sort((a, b) => b - a);
  const second = lastNz.length > 1 ? lastNz[1] : lastNz.length === 1 ? lastNz[0] : 0;

  return [
    Math.log(Math.max(1, level)),
    clamp(s7, -0.3, 0.35),
    clamp(s14, -0.3, 0.35),
    Math.log((Math.max(1, level) * 30) / Math.max(1, need)),
    Math.log(Math.max(0.002, fav)),
    g.avg_session_min,
    Math.log(Math.max(1, g.days_since_release)),
    spike,
    Math.log(Math.max(1, last3 + 1)) - Math.log(Math.max(1, last7mean + 1)),
    Math.log(Math.max(0.5, wr)),
    young ? 1 : 0,
    Math.log(Math.max(1, visits)),
    Math.log(Math.max(1, nz.length)),
    Math.log(Math.max(1, second)) - Math.log(Math.max(1, level)),
    clamp(s7 - s14, -0.3, 0.3),
  ];
}

function breakoutProb(g: Game, wr: number): number {
  const x = features(g, wr);
  let z = B;
  for (let i = 0; i < x.length; i++) z += ((x[i] - MU[i]) / SD[i]) * W[i];
  if (z > 35) return 1;
  if (z < -35) return 0;
  return 1 / (1 + Math.exp(-z));
}

function rank(snapshot: { games?: unknown }): string[] {
  const raw = Array.isArray(snapshot.games) ? snapshot.games : [];
  const games: Game[] = [];
  for (const r of raw) {
    if (r === null || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const daily = Array.isArray(o.daily_visits)
      ? (o.daily_visits as unknown[]).map((v) => (typeof v === "number" && Number.isFinite(v) ? v : 0))
      : [];
    games.push({
      id: String(o.id ?? ""),
      visits: typeof o.visits === "number" ? o.visits : 0,
      favorites: typeof o.favorites === "number" ? o.favorites : 0,
      avg_session_min: typeof o.avg_session_min === "number" ? o.avg_session_min : 0,
      days_since_release: typeof o.days_since_release === "number" ? o.days_since_release : 1,
      daily_visits: daily,
    });
  }
  const wr = weekRatio(games);
  // Dead week: the platform is shrinking and nothing in the practice data
  // ever broke out from a week this weak, so answer empty and take the
  // guaranteed point instead of a certain zero.
  if (wr < DEAD_DRIFT) return [];
  const scored: { p: number; id: string }[] = [];
  for (const g of games) {
    if (g.id === "" || !(g.visits < 25000)) continue;
    scored.push({ p: breakoutProb(g, wr), id: g.id });
  }
  // Likeliest first; id breaks ties so the bytes are identical every run.
  scored.sort((a, b) => (b.p - a.p !== 0 ? b.p - a.p : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // List length adapts to the week: a quiet week holds 2-4 breakouts, so a
  // short list (extra picks only dilute); a normal week holds 4-8; a viral
  // week holds 11-18, so fill all ten slots.
  const cap = wr < 0.99 ? 3 : wr <= 1.15 ? 6 : 10;
  const picks: string[] = [];
  for (const s of scored) {
    if (picks.length >= cap) break;
    if (s.p <= PICK_PROB) break;
    picks.push(s.id);
  }
  return picks;
}

function resolveInput(): { path: string; id: string } {
  const arg = process.argv[2];
  if (arg) {
    if (existsSync(arg) && statSync(arg).isDirectory()) {
      const files = readdirSync(arg).filter((f) => f.endsWith(".in")).sort();
      if (files.length === 0) throw new Error(`no .in file in ${arg}`);
      return { path: join(arg, files[0]), id: files[0].slice(0, -3) };
    }
    return { path: arg, id: basename(arg).replace(/\.in$/, "") };
  }
  const dir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const files = readdirSync(dir).filter((f) => f.endsWith(".in")).sort();
  if (files.length === 0) throw new Error(`no .in file in ${dir}`);
  return { path: join(dir, files[0]), id: files[0].slice(0, -3) };
}

function main(): void {
  const { path, id } = resolveInput();
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as { games?: unknown };
  const ranked = rank(snapshot);
  const text = JSON.stringify({ ranked }) + "\n";
  const argOut = process.argv[3];
  if (argOut) {
    if (argOut.endsWith(".out")) {
      writeFileSync(argOut, text);
    } else {
      mkdirSync(argOut, { recursive: true });
      writeFileSync(join(argOut, `${id}.out`), text);
    }
    return;
  }
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${id}.out`), text);
}

main();
