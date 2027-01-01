import { COST_PRESETS, orderCost, resolveCostModel, type CostModel } from "./costs.js";
import { sma, realisedVol } from "./indicators.js";
import type { Bar, Decision, EngineState, EquityPoint, PendingOrder, Position, StrategyContext, Trade, Universe } from "./types.js";

export interface EngineConfig {
  capital: number;
  maxPositions: number;
  /** hard cap per position as a fraction of equity */
  maxPositionPct: number;
  sizing: "fixed" | "risk" | "volTarget";
  /** fraction of equity risked per trade when sizing = risk (needs a stop) */
  riskPerTrade: number;
  /** annualised vol each position is sized to when sizing = volTarget */
  targetVol: number;
  cost: string | CostModel;
  slippageBps: number;
  /** max fraction of 20-day average volume per order (0 = off) */
  maxParticipation: number;
  /** portfolio drawdown that flattens everything and halts entries (0 = off) */
  killDrawdown: number;
  killCooldownDays: number;
  /** block new entries while benchmark close < its SMA(n) (0 = off) */
  regimeSma: number;
  minPrice: number;
  /** skip buys smaller than this: flat charges would swallow them */
  minOrderValue: number;
  /** only offer the strategy stocks whose average daily turnover over the past 60 bars, as of that day, clears this (0 = off) */
  minTurnover: number;
  /** only offer stocks that were in an index on that day (research only, not saved with a session) */
  members?: (symbol: string, date: string) => boolean;
  /** a held stock with no bar for this many calendar days is written off as delisted, 30% below its last close (0 = off) */
  staleExitDays: number;
  /** annual yield earned on idle cash (liquid fund / overnight rate); 0 = none */
  cashYield: number;
  /** graded drawdown de-risking: new-entry size shrinks linearly from 1x at `ddDeriskStart` to `ddDeriskFloor` at `ddDeriskFull` (0 = off) */
  ddDeriskStart: number;
  ddDeriskFull: number;
  ddDeriskFloor: number;
  /** portfolio volatility target (annual, e.g. 0.12): new-entry size shrinks when realised portfolio vol exceeds it (0 = off) */
  portVolTarget: number;
}

export const DEFAULT_ENGINE: EngineConfig = {
  capital: 1_000_000,
  maxPositions: 10,
  maxPositionPct: 0.2,
  sizing: "risk",
  riskPerTrade: 0.01,
  targetVol: 0.2,
  cost: "delivery",
  slippageBps: 5,
  maxParticipation: 0.05,
  killDrawdown: 0.25,
  killCooldownDays: 20,
  regimeSma: 0,
  minPrice: 5,
  minOrderValue: 2000,
  minTurnover: 0,
  staleExitDays: 0,
  cashYield: 0,
  ddDeriskStart: 0,
  ddDeriskFull: 0.2,
  ddDeriskFloor: 0.4,
  portVolTarget: 0,
};

export function freshState(capital: number): EngineState {
  return { cash: capital, positions: {}, pending: [], equityCurve: [], trades: [], peakEquity: capital, totalCosts: 0, journal: [] };
}

function addDays(d: string, n: number): string {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/**
 * A day with one single price, 1.8% or more from the last close, is a share stuck at its daily price limit: at the
 * upper one nobody sells, at the lower one nobody buys. Returns 1, -1, or 0 for an ordinary day.
 */
export function lockedDay(bar: Bar, prevClose: number): number {
  if (bar.h - bar.l > bar.c * 1e-4) return 0;
  const move = bar.c / prevClose - 1;
  return move >= 0.018 ? 1 : move <= -0.018 ? -1 : 0;
}

export class Engine {
  readonly cfg: EngineConfig;
  readonly cost: CostModel;
  state: EngineState;
  private idxMaps = new Map<string, Map<string, number>>();
  private lastClose = new Map<string, number>();
  private benchIdxMap?: Map<string, number>;
  private benchSma?: number[];
  private today = "";
  private lastSeen = new Map<string, string>();
  private turnover = new Map<string, number[]>(); // running total of close x volume

  constructor(cfg: Partial<EngineConfig>, private universe: Universe, private benchmark?: Bar[], state?: EngineState) {
    this.cfg = { ...DEFAULT_ENGINE, ...cfg };
    this.cost = resolveCostModel(this.cfg.cost) ?? COST_PRESETS.delivery;
    this.state = state ?? freshState(this.cfg.capital);
    for (const [sym, bars] of universe) {
      const m = new Map<string, number>();
      bars.forEach((b, i) => m.set(b.t, i));
      this.idxMaps.set(sym, m);
    }
    if (benchmark) {
      this.benchIdxMap = new Map(benchmark.map((b, i) => [b.t, i]));
      if (this.cfg.regimeSma > 0) this.benchSma = sma(benchmark.map((b) => b.c), this.cfg.regimeSma);
    }
  }

  /** Restore last-known closes up to `date` (needed when resuming a saved paper session). */
  prime(date: string) {
    for (const [sym, bars] of this.universe) {
      for (let i = bars.length - 1; i >= 0; i--) {
        if (bars[i].t <= date) {
          this.lastClose.set(sym, bars[i].c);
          break;
        }
      }
    }
  }

  private idxOf(sym: string, date: string): number {
    return this.idxMaps.get(sym)?.get(date) ?? -1;
  }
  private barOf(sym: string, date: string): Bar | undefined {
    const i = this.idxOf(sym, date);
    return i >= 0 ? this.universe.get(sym)![i] : undefined;
  }
  private slip(): number {
    return this.cfg.slippageBps / 10_000;
  }

  equity(): number {
    let e = this.state.cash;
    for (const p of Object.values(this.state.positions)) e += p.qty * (this.lastClose.get(p.symbol) ?? p.entryPrice);
    return e;
  }

  private closePosition(pos: Position, rawPrice: number, date: string, reason: string) {
    const price = rawPrice * (1 - this.slip());
    const proceeds = pos.qty * price;
    const cost = orderCost(this.cost, "sell", proceeds);
    this.state.cash += proceeds - cost;
    this.state.totalCosts += cost;
    const basis = pos.qty * pos.entryPrice + pos.entryCost;
    const pnl = proceeds - cost - basis;
    const trade: Trade = {
      symbol: pos.symbol,
      entryDate: pos.entryDate,
      exitDate: date,
      entryPrice: pos.entryPrice,
      exitPrice: price,
      qty: pos.qty,
      pnl,
      pnlPct: pnl / basis,
      costs: pos.entryCost + cost,
      holdDays: Math.round((Date.parse(date) - Date.parse(pos.entryDate)) / 86_400_000),
      exitReason: reason,
      rMultiple: pos.initialRisk && pos.initialRisk > 0 ? pnl / (pos.initialRisk * pos.qty) : undefined,
      tags: pos.tags,
    };
    this.state.trades.push(trade);
    this.state.journal.push({ t: date, kind: reason.startsWith("stop") ? "stop" : reason === "target" ? "target" : "fill", symbol: pos.symbol, side: "sell", qty: pos.qty, price, note: reason });
    delete this.state.positions[pos.symbol];
  }

  /** 1 if the share sat at its upper limit all day, -1 at its lower limit, 0 if it could be traded both ways. */
  private lockedOn(sym: string, date: string): number {
    const i = this.idxOf(sym, date);
    return i > 0 ? lockedDay(this.universe.get(sym)![i], this.universe.get(sym)![i - 1].c) : 0;
  }

  /** Advance one trading day: fill pending orders at the open, run stops, mark to market. */
  step(date: string): EquityPoint {
    this.today = date;
    const st = this.state;

    // 1) pending orders fill at today's open - sells first to free cash
    const remaining: PendingOrder[] = [];
    const orders = [...st.pending].sort((a, b) => (a.side === b.side ? 0 : a.side === "sell" ? -1 : 1));
    for (const o of orders) {
      const bar = this.barOf(o.symbol, date);
      if (!bar) {
        if (o.side === "sell") remaining.push(o); // keep trying to exit
        else st.journal.push({ t: date, kind: "skip", symbol: o.symbol, side: "buy", note: "no bar on fill day" });
        continue;
      }
      if (o.side === "sell") {
        const pos = st.positions[o.symbol];
        if (pos && this.lockedOn(o.symbol, date) < 0) remaining.push(o); // no buyers all day: try again tomorrow
        else if (pos) this.closePosition(pos, bar.o, date, o.reason ?? "signal");
      } else {
        if (st.positions[o.symbol]) continue;
        if (this.lockedOn(o.symbol, date) > 0) {
          st.journal.push({ t: date, kind: "skip", symbol: o.symbol, side: "buy", note: "locked at its upper limit: nobody was selling" });
          continue;
        }
        const price = bar.o * (1 + this.slip());
        let qty = Math.min(o.qty, Math.floor(st.cash / (price * 1.004)));
        while (qty > 0 && qty * price + orderCost(this.cost, "buy", qty * price) > st.cash) qty--;
        if (qty < 1 || qty * price < this.cfg.minOrderValue) {
          st.journal.push({ t: date, kind: "skip", symbol: o.symbol, side: "buy", note: "insufficient cash at fill" });
          continue;
        }
        const notional = qty * price;
        const cost = orderCost(this.cost, "buy", notional);
        st.cash -= notional + cost;
        st.totalCosts += cost;
        const validStop = o.stop !== undefined && o.stop < price ? o.stop : undefined;
        st.positions[o.symbol] = {
          symbol: o.symbol,
          qty,
          entryDate: date,
          entryPrice: price,
          entryCost: cost,
          stop: validStop,
          takeProfit: o.takeProfit !== undefined && o.takeProfit > price ? o.takeProfit : undefined,
          trailDist: o.trailDist,
          initialRisk: validStop !== undefined ? price - validStop : undefined,
          tags: o.tags,
        };
        st.journal.push({ t: date, kind: "fill", symbol: o.symbol, side: "buy", qty, price, note: o.reason });
      }
    }
    st.pending = remaining;

    // 2) protective stops / targets, gap-aware; stop wins if both hit the same bar (conservative)
    for (const pos of Object.values(st.positions)) {
      const bar = this.barOf(pos.symbol, date);
      if (!bar || this.lockedOn(pos.symbol, date) < 0) continue;
      if (pos.stop !== undefined && bar.l <= pos.stop) {
        this.closePosition(pos, bar.o <= pos.stop ? bar.o : pos.stop, date, bar.o <= pos.stop ? "stop_gap" : "stop");
      } else if (pos.takeProfit !== undefined && bar.h >= pos.takeProfit) {
        this.closePosition(pos, bar.o >= pos.takeProfit ? bar.o : pos.takeProfit, date, "target");
      }
    }

    // idle cash is not dead money: accrue a liquid-fund style yield for the calendar days elapsed
    if (this.cfg.cashYield > 0 && st.lastDate && st.cash > 0) {
      const days = (Date.parse(date) - Date.parse(st.lastDate)) / 86_400_000;
      if (days > 0) st.cash *= 1 + (this.cfg.cashYield * days) / 365;
    }

    // 3) mark to market, ratchet trailing stops (effective from the next bar)
    for (const [sym] of this.universe) {
      const b = this.barOf(sym, date);
      if (b) {
        this.lastClose.set(sym, b.c);
        this.lastSeen.set(sym, date);
      }
    }
    if (this.cfg.staleExitDays > 0) {
      for (const pos of Object.values(st.positions)) {
        const seen = this.lastSeen.get(pos.symbol);
        if (seen && (Date.parse(date) - Date.parse(seen)) / 86_400_000 > this.cfg.staleExitDays) {
          this.closePosition(pos, (this.lastClose.get(pos.symbol) ?? pos.entryPrice) * 0.7, date, "delisted");
          st.pending = st.pending.filter((o) => o.symbol !== pos.symbol);
        }
      }
    }
    for (const pos of Object.values(st.positions)) {
      const c = this.lastClose.get(pos.symbol);
      if (c !== undefined && pos.trailDist !== undefined) {
        const ns = c - pos.trailDist;
        if (ns > (pos.stop ?? -Infinity)) pos.stop = ns;
      }
    }
    const equity = this.equity();
    st.peakEquity = Math.max(st.peakEquity, equity);

    // 4) portfolio kill switch
    if (this.cfg.killDrawdown > 0 && equity < st.peakEquity * (1 - this.cfg.killDrawdown) && Object.keys(st.positions).length > 0) {
      for (const pos of Object.values(st.positions)) st.pending.push({ symbol: pos.symbol, side: "sell", qty: pos.qty, decidedOn: date, reason: "kill_switch" });
      st.pending = st.pending.filter((o) => o.side === "sell");
      st.haltUntil = addDays(date, this.cfg.killCooldownDays);
      st.peakEquity = equity;
      st.journal.push({ t: date, kind: "kill", note: `drawdown limit ${(this.cfg.killDrawdown * 100).toFixed(0)}% hit; halted until ${st.haltUntil}` });
    }

    const invested = equity - st.cash;
    const point: EquityPoint = { t: date, equity, cash: st.cash, exposure: equity > 0 ? invested / equity : 0, positions: Object.keys(st.positions).length };
    st.equityCurve.push(point);
    st.lastDate = date;
    return point;
  }

  /** Judged only on bars up to `date`, so a backtest never knows which stocks became liquid later. */
  private liquid(sym: string, date: string): boolean {
    const i = this.idxOf(sym, date);
    if (i < 19) return false;
    let sums = this.turnover.get(sym);
    if (!sums) {
      let total = 0;
      sums = this.universe.get(sym)!.map((b) => (total += b.c * b.v));
      this.turnover.set(sym, sums);
    }
    const n = Math.min(60, i + 1);
    return (sums[i] - (i >= n ? sums[i - n] : 0)) / n >= this.cfg.minTurnover;
  }

  context(date: string): StrategyContext {
    const all = [...this.universe.keys()];
    const { members, minTurnover } = this.cfg;
    const symbols = minTurnover > 0 || members ? all.filter((s) => this.state.positions[s] || ((!members || members(s, date)) && (minTurnover <= 0 || this.liquid(s, date)))) : all;
    return {
      date,
      symbols,
      idx: (s) => this.idxOf(s, date),
      bar: (s) => this.barOf(s, date),
      series: (s) => this.universe.get(s) ?? [],
      position: (s) => this.state.positions[s],
      closedTrades: () => this.state.trades,
      equity: this.equity(),
      benchIdx: () => this.benchIdxMap?.get(date) ?? -1,
    };
  }

  private regimeOk(date: string): boolean {
    if (!this.benchSma || !this.benchmark || !this.benchIdxMap) return true;
    const i = this.benchIdxMap.get(date);
    if (i === undefined) return true;
    const s = this.benchSma[i];
    return Number.isNaN(s) ? true : this.benchmark[i].c >= s;
  }

  /** Turn strategy decisions (made on today's close) into orders for tomorrow's open. */
  decide(date: string, decisions: Decision[]) {
    const st = this.state;
    const equity = this.equity();
    const halted = st.haltUntil !== undefined && date < st.haltUntil;
    const regimeOk = this.regimeOk(date);
    const hasPendingSell = (s: string) => st.pending.some((o) => o.symbol === s && o.side === "sell");
    const hasPendingBuy = (s: string) => st.pending.some((o) => o.symbol === s && o.side === "buy");

    const entries: Decision[] = [];
    for (const d of decisions) {
      const pos = st.positions[d.symbol];
      if (d.want === "flat") {
        if (pos && !hasPendingSell(d.symbol)) st.pending.push({ symbol: d.symbol, side: "sell", qty: pos.qty, decidedOn: date, reason: d.reason ?? "signal" });
        st.pending = st.pending.filter((o) => !(o.side === "buy" && o.symbol === d.symbol));
        continue;
      }
      if (pos) {
        // already long: only manage protective levels (stops only ever ratchet up)
        if (d.stop !== undefined && d.stop < (this.lastClose.get(d.symbol) ?? Infinity)) pos.stop = Math.max(pos.stop ?? -Infinity, d.stop);
        if (d.takeProfit !== undefined) pos.takeProfit = d.takeProfit;
        if (d.trailDist !== undefined) pos.trailDist = d.trailDist;
        continue;
      }
      if (!hasPendingBuy(d.symbol)) entries.push(d);
    }

    if (halted || !regimeOk) {
      if (entries.length) st.journal.push({ t: date, kind: "skip", note: `${entries.length} entries blocked (${halted ? "kill-switch cooldown" : "benchmark below regime SMA"})` });
      return;
    }

    // portfolio-level risk brakes (only ever shrink new positions)
    let globalMult = 1;
    if (this.cfg.ddDeriskStart > 0 && st.peakEquity > 0) {
      const dd = Math.max(0, 1 - equity / st.peakEquity);
      if (dd > this.cfg.ddDeriskStart) {
        const span = Math.max(1e-9, this.cfg.ddDeriskFull - this.cfg.ddDeriskStart);
        globalMult *= Math.max(this.cfg.ddDeriskFloor, 1 - ((dd - this.cfg.ddDeriskStart) / span) * (1 - this.cfg.ddDeriskFloor));
      }
    }
    if (this.cfg.portVolTarget > 0 && st.equityCurve.length >= 31) {
      const tail = st.equityCurve.slice(-31);
      const r: number[] = [];
      for (let k = 1; k < tail.length; k++) r.push(tail[k].equity / tail[k - 1].equity - 1);
      const m = r.reduce((x, y) => x + y, 0) / r.length;
      const vol = Math.sqrt(r.reduce((x, y) => x + (y - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
      if (vol > this.cfg.portVolTarget) globalMult *= Math.max(0.4, this.cfg.portVolTarget / vol);
    }

    entries.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const pendingSells = st.pending.filter((o) => o.side === "sell");
    const pendingBuys = st.pending.filter((o) => o.side === "buy");
    let slots = this.cfg.maxPositions - (Object.keys(st.positions).length - pendingSells.length + pendingBuys.length);
    let available =
      st.cash +
      pendingSells.reduce((s, o) => s + (st.positions[o.symbol]?.qty ?? 0) * (this.lastClose.get(o.symbol) ?? 0), 0) -
      pendingBuys.reduce((s, o) => s + o.qty * (this.lastClose.get(o.symbol) ?? 0), 0);

    for (const d of entries) {
      if (slots <= 0) break;
      const i = this.idxOf(d.symbol, date);
      if (i < 0) continue;
      const series = this.universe.get(d.symbol)!;
      const ref = series[i].c;
      if (ref < this.cfg.minPrice) continue;

      const cap = equity * Math.min(this.cfg.maxPositionPct, d.weight ?? Infinity);
      let notional = d.fixedWeight ? cap : Math.min(cap, equity / this.cfg.maxPositions);
      if (d.fixedWeight) {
        // the strategy has already said how much
      } else if (this.cfg.sizing === "risk" && d.stop !== undefined && d.stop < ref) {
        const qtyRisk = Math.floor((equity * this.cfg.riskPerTrade) / (ref - d.stop));
        notional = Math.min(cap, qtyRisk * ref);
      } else if (this.cfg.sizing === "volTarget") {
        const closes = series.slice(Math.max(0, i - 80), i + 1).map((b) => b.c);
        const vol = realisedVol(closes, 60)[closes.length - 1];
        if (Number.isFinite(vol) && vol > 0) notional = Math.min(cap, equity * (this.cfg.targetVol / vol));
      }
      notional = Math.min(cap, notional * (d.sizeMult !== undefined && d.sizeMult > 0 ? d.sizeMult : 1) * globalMult);
      notional = Math.min(notional, available * 0.995);
      let qty = Math.floor(notional / ref);
      if (this.cfg.maxParticipation > 0 && i >= 19) {
        let v = 0;
        for (let j = i - 19; j <= i; j++) v += series[j].v;
        qty = Math.min(qty, Math.floor((v / 20) * this.cfg.maxParticipation));
      }
      if (qty < 1 || qty * ref < this.cfg.minOrderValue) continue;
      st.pending.push({ symbol: d.symbol, side: "buy", qty, decidedOn: date, reason: d.reason ?? "signal", stop: d.stop, takeProfit: d.takeProfit, trailDist: d.trailDist, tags: d.tags });
      available -= qty * ref;
      slots--;
    }
  }

  /** Liquidate everything at the last close (used at the end of a backtest). */
  closeAll(date: string, reason = "end") {
    for (const pos of Object.values(this.state.positions)) this.closePosition(pos, this.lastClose.get(pos.symbol) ?? pos.entryPrice, date, reason);
    const last = this.state.equityCurve[this.state.equityCurve.length - 1];
    if (last && last.t === date) {
      last.equity = this.equity();
      last.cash = this.state.cash;
      last.exposure = 0;
      last.positions = 0;
    }
  }
}
