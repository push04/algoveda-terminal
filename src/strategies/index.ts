import type { Bar, Decision, Params, StrategyDef, Universe } from "../types.js";
import { adx, atr, bollinger, ema, macd, priorHigh, priorLow, roc, rsi, sma, supertrend, closes, realisedVol } from "../indicators.js";
import { atrLevels, calendarDaysHeld, num, perSymbol, rebalanceDays } from "./common.js";
import { mlScores } from "./ml_scores.js";
import { buildAdaptive } from "./adaptive.js";
import { factorRank } from "./factor_rank.js";
import { nseMomentum } from "./nse_momentum.js";
import { shield } from "./shield.js";
import { guarded } from "./guarded.js";
import { swing } from "./swing.js";

const bool = (p: Params, k: string) => p[k] === true || p[k] === "true" || p[k] === 1;

/* ------------------------------------------------------------------ sma_cross */
const smaCross: StrategyDef = {
  name: "sma_cross",
  description: "Trend following: enter when the fast SMA crosses above the slow SMA, exit when it crosses back. ATR trailing stop.",
  defaults: { fast: 20, slow: 100, atrN: 14, stopAtr: 3, trail: true, adxMin: 0 },
  grid: { fast: [10, 20, 30, 50], slow: [80, 100, 150, 200], stopAtr: [2, 3, 4] },
  validate: (p) => num(p, "fast") < num(p, "slow"),
  create(p, universe) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { f: sma(c, num(p, "fast")), s: sma(c, num(p, "slow")), a: atr(b, num(p, "atrN")), adx: adx(b, 14).adx };
    });
    return {
      warmup: num(p, "slow"),
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          const c = ctx.series(sym)[i].c;
          if ([x.f[i], x.s[i], x.f[i - 1], x.s[i - 1]].some(Number.isNaN)) continue;
          const held = !!ctx.position(sym);
          if (held) {
            if (x.f[i] < x.s[i]) out.push({ symbol: sym, want: "flat", reason: "trend_end" });
          } else if (x.f[i] > x.s[i] && x.f[i - 1] <= x.s[i - 1] && (num(p, "adxMin") <= 0 || x.adx[i] >= num(p, "adxMin"))) {
            out.push({ symbol: sym, want: "long", score: (x.f[i] / x.s[i] - 1) * 100, ...atrLevels(c, x.a[i], num(p, "stopAtr"), bool(p, "trail")), reason: "sma_cross" });
          }
        }
        return out;
      },
    };
  },
};

/* -------------------------------------------------------------- rsi_reversion */
const rsiReversion: StrategyDef = {
  name: "rsi_reversion",
  description: "Mean reversion: buy oversold RSI dips inside a long-term uptrend, exit on RSI recovery or a time stop.",
  defaults: { rsiN: 4, entry: 25, exit: 60, trendN: 200, atrN: 14, stopAtr: 3, maxHoldDays: 15 },
  grid: { rsiN: [2, 3, 4, 7, 14], entry: [15, 20, 25, 30], exit: [50, 60, 70] },
  validate: (p) => num(p, "entry") < num(p, "exit"),
  create(p, universe) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { r: rsi(c, num(p, "rsiN")), t: sma(c, num(p, "trendN")), a: atr(b, num(p, "atrN")) };
    });
    return {
      warmup: num(p, "trendN"),
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          const c = ctx.series(sym)[i].c;
          if (Number.isNaN(x.r[i]) || Number.isNaN(x.t[i])) continue;
          if (ctx.position(sym)) {
            if (x.r[i] >= num(p, "exit")) out.push({ symbol: sym, want: "flat", reason: "rsi_recovered" });
            else if (calendarDaysHeld(ctx, sym) >= num(p, "maxHoldDays")) out.push({ symbol: sym, want: "flat", reason: "time_stop" });
          } else if (x.r[i] <= num(p, "entry") && c > x.t[i]) {
            out.push({ symbol: sym, want: "long", score: num(p, "entry") - x.r[i], ...atrLevels(c, x.a[i], num(p, "stopAtr"), false), reason: "rsi_dip" });
          }
        }
        return out;
      },
    };
  },
};

/* ------------------------------------------------------------------- donchian */
const donchian: StrategyDef = {
  name: "donchian",
  description: "Turtle-style breakout: buy a close above the prior N-day high, exit below the prior M-day low. ATR trailing stop.",
  defaults: { entryN: 55, exitN: 20, atrN: 20, stopAtr: 2, trendN: 0 },
  grid: { entryN: [20, 40, 55, 80], exitN: [10, 20, 30], stopAtr: [2, 3] },
  validate: (p) => num(p, "exitN") < num(p, "entryN"),
  create(p, universe) {
    const ind = perSymbol(universe, (b) => ({
      hi: priorHigh(b, num(p, "entryN")),
      lo: priorLow(b, num(p, "exitN")),
      a: atr(b, num(p, "atrN")),
      t: num(p, "trendN") > 0 ? sma(closes(b), num(p, "trendN")) : null,
    }));
    return {
      warmup: num(p, "entryN"),
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          const c = ctx.series(sym)[i].c;
          if (Number.isNaN(x.hi[i]) || Number.isNaN(x.lo[i])) continue;
          if (ctx.position(sym)) {
            if (c < x.lo[i]) out.push({ symbol: sym, want: "flat", reason: "channel_exit" });
          } else if (c > x.hi[i] && (!x.t || c > x.t[i])) {
            out.push({ symbol: sym, want: "long", score: (c / x.hi[i] - 1) * 100, ...atrLevels(c, x.a[i], num(p, "stopAtr"), true), reason: "breakout" });
          }
        }
        return out;
      },
    };
  },
};

/* ----------------------------------------------------------------- supertrend */
const supertrendStrat: StrategyDef = {
  name: "supertrend",
  description: "Enter when Supertrend flips bullish; the Supertrend line is the stop; exit on flip bearish.",
  defaults: { n: 10, mult: 3 },
  grid: { n: [7, 10, 14, 20], mult: [2, 2.5, 3, 4] },
  create(p, universe) {
    const ind = perSymbol(universe, (b) => supertrend(b, num(p, "n"), num(p, "mult")));
    return {
      warmup: num(p, "n") * 2,
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          if (Number.isNaN(x.dir[i]) || Number.isNaN(x.dir[i - 1])) continue;
          if (ctx.position(sym)) {
            if (x.dir[i] === -1) out.push({ symbol: sym, want: "flat", reason: "supertrend_flip" });
            else out.push({ symbol: sym, want: "long", stop: x.line[i] }); // ratchet stop up to the line
          } else if (x.dir[i] === 1 && x.dir[i - 1] === -1) {
            const c = ctx.series(sym)[i].c;
            out.push({ symbol: sym, want: "long", score: (c / x.line[i] - 1) * 100, stop: x.line[i], reason: "supertrend_flip" });
          }
        }
        return out;
      },
    };
  },
};

/* ------------------------------------------------------ bollinger_reversion */
const bollingerReversion: StrategyDef = {
  name: "bollinger_reversion",
  description: "Buy closes below the lower Bollinger band while above the long-term trend; exit at the middle band.",
  defaults: { n: 20, k: 2, trendN: 200, atrN: 14, stopAtr: 3, maxHoldDays: 20 },
  grid: { n: [10, 20, 30], k: [1.5, 2, 2.5], stopAtr: [2, 3] },
  create(p, universe) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { bb: bollinger(c, num(p, "n"), num(p, "k")), t: sma(c, num(p, "trendN")), a: atr(b, num(p, "atrN")) };
    });
    return {
      warmup: num(p, "trendN"),
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          const c = ctx.series(sym)[i].c;
          if ([x.bb.mid[i], x.bb.lower[i], x.t[i]].some(Number.isNaN)) continue;
          if (ctx.position(sym)) {
            if (c >= x.bb.mid[i]) out.push({ symbol: sym, want: "flat", reason: "mean_reached" });
            else if (calendarDaysHeld(ctx, sym) >= num(p, "maxHoldDays")) out.push({ symbol: sym, want: "flat", reason: "time_stop" });
          } else if (c < x.bb.lower[i] && c > x.t[i]) {
            out.push({ symbol: sym, want: "long", score: (x.bb.lower[i] - c) / c * 100, ...atrLevels(c, x.a[i], num(p, "stopAtr"), false), reason: "band_dip" });
          }
        }
        return out;
      },
    };
  },
};

/* ------------------------------------------------------------------ macd_adx */
const macdAdx: StrategyDef = {
  name: "macd_adx",
  description: "MACD histogram turns positive with ADX confirming a real trend and price above its trend MA.",
  defaults: { fast: 12, slow: 26, signal: 9, adxMin: 22, trendN: 100, atrN: 14, stopAtr: 3 },
  grid: { adxMin: [15, 20, 25, 30], trendN: [50, 100, 150], stopAtr: [2, 3, 4] },
  validate: (p) => num(p, "fast") < num(p, "slow"),
  create(p, universe) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { m: macd(c, num(p, "fast"), num(p, "slow"), num(p, "signal")), adx: adx(b, 14).adx, t: sma(c, num(p, "trendN")), a: atr(b, num(p, "atrN")) };
    });
    return {
      warmup: Math.max(num(p, "slow") + num(p, "signal"), num(p, "trendN")),
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          const c = ctx.series(sym)[i].c;
          if ([x.m.hist[i], x.m.hist[i - 1], x.adx[i], x.t[i]].some(Number.isNaN)) continue;
          if (ctx.position(sym)) {
            if (x.m.hist[i] < 0) out.push({ symbol: sym, want: "flat", reason: "macd_negative" });
          } else if (x.m.hist[i] > 0 && x.m.hist[i - 1] <= 0 && x.adx[i] >= num(p, "adxMin") && c > x.t[i]) {
            out.push({ symbol: sym, want: "long", score: x.adx[i], ...atrLevels(c, x.a[i], num(p, "stopAtr"), true), reason: "macd_adx" });
          }
        }
        return out;
      },
    };
  },
};

/* ----------------------------------------------------------- momentum_rotation */
const momentumRotation: StrategyDef = {
  name: "momentum_rotation",
  description: "Cross-sectional momentum: periodically hold the top-N stocks by (lookback-skip) return that sit above their trend MA; rotate out the rest.",
  defaults: { lookback: 126, skip: 21, topN: 8, rebalance: "monthly", trendN: 200, volAdjust: true, atrN: 20, stopAtr: 4 },
  grid: { lookback: [63, 126, 189, 252], topN: [5, 8, 12], skip: [0, 21] },
  validate: (p) => num(p, "skip") < num(p, "lookback"),
  create(p, universe) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { c, t: sma(c, num(p, "trendN")), vol: realisedVol(c, 60), a: atr(b, num(p, "atrN")) };
    });
    const isRebalance = rebalanceDays(universe, p.rebalance);
    return {
      warmup: Math.max(num(p, "lookback"), num(p, "trendN")),
      onBar(ctx) {
        if (!isRebalance(ctx.date)) return [];

        const ranked: { sym: string; score: number; c: number; a: number }[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          const x = ind.get(sym)!;
          const lb = num(p, "lookback");
          const sk = num(p, "skip");
          if (i < lb || Number.isNaN(x.t[i]) || x.c[i] <= x.t[i]) continue;
          const past = x.c[i - lb];
          const recent = x.c[i - sk];
          if (!(past > 0)) continue;
          const ret = recent / past - 1;
          if (ret <= 0) continue; // absolute momentum filter
          const v = x.vol[i];
          ranked.push({ sym, score: bool(p, "volAdjust") && v > 0 ? ret / v : ret, c: x.c[i], a: x.a[i] });
        }
        ranked.sort((a, b) => b.score - a.score);
        const keep = new Set(ranked.slice(0, num(p, "topN")).map((r) => r.sym));
        const out: Decision[] = [];
        for (const sym of ctx.symbols) if (ctx.position(sym) && !keep.has(sym)) out.push({ symbol: sym, want: "flat", reason: "rotated_out" });
        for (const r of ranked) if (keep.has(r.sym)) out.push({ symbol: r.sym, want: "long", score: r.score, ...atrLevels(r.c, r.a, num(p, "stopAtr"), true), reason: "top_momentum" });
        return out;
      },
    };
  },
};

/* ------------------------------------------------------------- trend_ensemble */
const trendEnsemble: StrategyDef = {
  name: "trend_ensemble",
  description: "Six independent trend/momentum votes (SMA, Supertrend, MACD, ADX/DI, 6m ROC, price vs MA). Enter at >= entryVotes, exit at <= exitVotes.",
  defaults: { entryVotes: 4, exitVotes: 1, atrN: 14, stopAtr: 4 }, // chosen on 2016-2022 only (stable plateau); 2023+ held out
  grid: { entryVotes: [4, 5, 6], exitVotes: [1, 2, 3], stopAtr: [2, 3, 4] },
  validate: (p) => num(p, "exitVotes") < num(p, "entryVotes"),
  create(p, universe) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      const a = adx(b, 14);
      return { s50: sma(c, 50), s200: sma(c, 200), st: supertrend(b, 10, 3), m: macd(c), a, r: roc(c, 126), ma100: sma(c, 100), atr: atr(b, num(p, "atrN")), c };
    });
    const votes = (x: ReturnType<typeof ind.get> & object, i: number): number => {
      let v = 0;
      if (x.s50[i] > x.s200[i]) v++;
      if (x.st.dir[i] === 1) v++;
      if (x.m.line[i] > x.m.signal[i]) v++;
      if (x.a.plusDI[i] > x.a.minusDI[i] && x.a.adx[i] >= 20) v++;
      if (x.r[i] > 0) v++;
      if (x.c[i] > x.ma100[i]) v++;
      return v;
    };
    return {
      warmup: 200,
      onBar(ctx) {
        const out: Decision[] = [];
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i < 1) continue;
          const x = ind.get(sym)!;
          if ([x.s50[i], x.s200[i], x.m.signal[i], x.a.adx[i], x.r[i], x.ma100[i]].some(Number.isNaN)) continue;
          const v = votes(x, i);
          if (ctx.position(sym)) {
            if (v <= num(p, "exitVotes")) out.push({ symbol: sym, want: "flat", reason: `votes=${v}` });
          } else if (v >= num(p, "entryVotes")) {
            out.push({ symbol: sym, want: "long", score: v * 100 + x.r[i] * 100, ...atrLevels(x.c[i], x.atr[i], num(p, "stopAtr"), true), reason: `votes=${v}` });
          }
        }
        return out;
      },
    };
  },
};

/* ------------------------------------------------------------------ buy_hold */
const buyHold: StrategyDef = {
  name: "buy_hold",
  description: "Baseline: buy everything once and hold. Set maxPositions = number of symbols.",
  defaults: {},
  create() {
    return {
      warmup: 0,
      onBar(ctx) {
        return ctx.symbols.filter((s) => ctx.idx(s) >= 0 && !ctx.position(s)).map((s) => ({ symbol: s, want: "long" as const }));
      },
    };
  },
};

export const STRATEGIES: Record<string, StrategyDef> = Object.fromEntries(
  [smaCross, rsiReversion, donchian, supertrendStrat, bollingerReversion, macdAdx, momentumRotation, trendEnsemble, factorRank, nseMomentum, shield, guarded, swing, mlScores, buyHold].map((s) => [s.name, s]),
);

STRATEGIES.adaptive = buildAdaptive((n) => getStrategy(n));

export function getStrategy(name: string): StrategyDef {
  const s = STRATEGIES[name];
  if (!s) throw new Error(`Unknown strategy "${name}". Available: ${Object.keys(STRATEGIES).join(", ")}`);
  return s;
}

export function mergeParams(def: StrategyDef, overrides: Params = {}): Params {
  return { ...def.defaults, ...overrides };
}

// re-exported for tests
export type { Bar, Universe };
export { ema };
