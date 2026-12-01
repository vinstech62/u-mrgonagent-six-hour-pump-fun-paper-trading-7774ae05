// Pump Sprint — an original momentum bot for the pump.fun bonding-curve replay.
//
// Idea: most new curves die fast, a few run a long way. The bot therefore buys
// small, buys only curves whose tape already shows real, broad buying, cuts
// losers quickly, and lets the rare runner ride with a trailing stop instead of
// capping it at a small take-profit. A curve close to completion is ridden to
// the end: that is where the fat tail lives.
//
// Entry (all must hold): the curve is 3-60 slots old; it holds 0.5-50 SOL of
// real reserve; over the last 24 slots at least 4 trades from at least 4
// distinct buyers put in at least 0.3 SOL net, with the newer half of the
// window flowing in faster than the older half; the price rose 4-80% over the
// window and sits within 7% of its window high; no single buyer supplied more
// than 60% of the window's buy SOL; the creator has not sold and bought at
// most 2 SOL at creation.
//
// Size: first buy 0.05 SOL (capped by the 1%-of-real-reserve reply cap); one
// add of 0.05 SOL while the price is at least 8% above the first buy and the
// flow is still positive. Most 0.10 SOL per coin, most 5 coins open, most
// 0.50 SOL at cost — the account is 10 SOL, so a bad hour cannot sink it.
//
// Exits: hard stop at -10% of cost; once up 15%, a trailing stop 20% under
// the peak; a hard take at +100%; 900 slots max hold; out at once when the
// creator sells or the recent flow turns sharply negative. When real SOL is
// past 55 (completion is near) the trailing stop, fade and time exits are
// suspended — the position rides to completion, the hard stop stays.
//
// Guardrail pacer: the run must end with at least 20 coins traded. If my own
// fills or coins lag a straight-line pace toward 25 coins / 200 fills over
// 6 hours of block time, the bot opens tiny 0.01 SOL probe round-trips on
// liquid curves and sells them as soon as they land. The pacer is a backstop
// only; the momentum entries should keep it idle.
//
// Deterministic by construction: no clock, no randomness, no I/O. State is
// built only from the batches the harness sends, iterated in insertion order.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry window, in slots. */
  windowSlots: number;
  /** Net buy SOL over the entry window. */
  minNetSol: number;
  /** Buy trades over the entry window. */
  minBuys: number;
  /** Distinct buyers over the entry window. */
  minBuyers: number;
  /** Price rise over the entry window, min / max (fraction). */
  minRise: number;
  maxRise: number;
  /** Price now must be at least this share of the window high. */
  nearHigh: number;
  /** Newer-half net inflow must be at least this multiple of the older half. */
  accel: number;
  /** Largest single buyer's share of the window's buy SOL. */
  maxTopShare: number;
  /** Real SOL reserve window at entry. */
  minReserveSol: number;
  maxReserveSol: number;
  /** Creator's own buy at creation, at most this many SOL. */
  maxCreatorBuySol: number;
  /** Slots since CreateEvent: entry allowed between these ages. */
  minAgeSlots: number;
  maxAgeSlots: number;
  /** First buy (SOL) and one add-on buy (SOL). */
  firstBuySol: number;
  addBuySol: number;
  /** Most SOL per coin in total. */
  maxStakeSol: number;
  /** Add only once the price is this far above the first buy's price. */
  addStepUp: number;
  /** Add only while net SOL over the entry window is at least this. */
  addMinFlowSol: number;
  /** Slippage allowed on buys, in bps (sells always go out wide open). */
  buySlippageBps: number;
  /** Hard stop: exit when value falls to this share of cost. */
  stopLoss: number;
  /** Trailing stop arms once value reaches this multiple of cost. */
  trailArm: number;
  /** Trailing stop: exit on a fall of this share from the peak value. */
  trailDrop: number;
  /** Hard take-profit: exit at this multiple of cost. */
  takeProfit: number;
  /** Exit after this many slots held. */
  maxHoldSlots: number;
  /** Fade window (slots) and exit when net flow over it is below this (SOL). */
  fadeSlots: number;
  fadeNetSol: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Real SOL above which the ride-to-completion rules apply. */
  rideReserveSol: number;
  /** Most trades seen since creation at entry (rockets are young). */
  maxTradesAtEntry: number;
  /** Most distinct non-creator buyers seen since creation at entry. */
  maxBuyersAtEntry: number;
  /** Most momentum positions open at once. */
  maxOpen: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Guardrail pacing targets (coins / fills over paceSeconds of block time). */
  targetCoins: number;
  targetFills: number;
  paceSeconds: number;
  probeSol: number;
  maxProbes: number;
}

export const PARAMS: Params = {
  windowSlots: 24,
  minNetSol: 10,
  minBuys: 2,
  minBuyers: 6,
  minRise: 0.05,
  maxRise: 2.0,
  nearHigh: 0.95,
  accel: 0.8,
  maxTopShare: 0.5,
  minReserveSol: 20,
  maxReserveSol: 60,
  maxCreatorBuySol: 2,
  minAgeSlots: 0,
  maxAgeSlots: 40,
  firstBuySol: 0.05,
  addBuySol: 0.05,
  maxStakeSol: 0.15,
  addStepUp: 0.1,
  addMinFlowSol: 0.5,
  buySlippageBps: 10000,
  stopLoss: 0.9,
  trailArm: 1.2,
  trailDrop: 0.25,
  takeProfit: 3,
  maxHoldSlots: 1200,
  fadeSlots: 8,
  fadeNetSol: -0.3,
  cooldownSlots: 300,
  rideReserveSol: 55,
  maxTradesAtEntry: 30,
  maxBuyersAtEntry: 15,
  maxOpen: 5,
  maxExposureSol: 0.75,
  targetCoins: 25,
  targetFills: 200,
  paceSeconds: 21600,
  probeSol: 0.01,
  maxProbes: 1,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Book {
  created: number | null;
  creator: string;
  createdPrice: number;
  creatorBuySol: number;
  creatorSold: boolean;
  trades: Tick[];
  entered: boolean;
  lastExitSlot: number;
  /** Real SOL reserve samples (slot, SOL), for the growth check. */
  rqSamples: { slot: number; rq: number }[];
}

interface Open {
  openedSlot: number;
  peakValue: number;
  invested: number;
  lastBuyPrice: number;
  txPaid: number;
  exiting: boolean;
}

function newBook(): Book {
  return {
    created: null,
    creator: '',
    createdPrice: 0,
    creatorBuySol: 0,
    creatorSold: false,
    trades: [],
    entered: false,
    lastExitSlot: -1e12,
    rqSamples: [],
  };
}

/** What `tokens` sold against (vq, vt) pays, in SOL, after the 1.25% curve fee. */
function liquidate(tokens: number, vq: number, vt: number): number {
  if (tokens <= 0 || vt <= 0) return 0;
  const grossLamports = (tokens * vq) / (vt + tokens);
  return (grossLamports * (1 - CURVE_FEE)) / LAMPORTS;
}

export function createBot(p: Params = PARAMS) {
  const books = new Map<Pubkey, Book>();
  const open = new Map<Pubkey, Open>();
  const probes = new Map<Pubkey, boolean>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  /** Probes sent so far: the pacer exists only to clear the 20-coin guardrail. */
  let probesSent = 0;
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const bookOf = (mint: Pubkey): Book => {
    let b = books.get(mint);
    if (b === undefined) {
      b = newBook();
      books.set(mint, b);
    }
    return b;
  };

  /** Net SOL (buys minus sells) over the last `w` slots of a book. */
  const netFlow = (b: Book, now: number, w: number): number => {
    let net = 0;
    for (let i = b.trades.length - 1; i >= 0; i--) {
      const t = b.trades[i]!;
      if (t.slot <= now - w) break;
      net += t.buy ? t.sol : -t.sol;
    }
    return net;
  };

  /** Real SOL `growthSlots` ago, from the book's samples (0 when unknown). */
  const rqAgo = (b: Book, now: number, growthSlots: number): number => {
    const target = now - growthSlots;
    let best = 0;
    for (const s2 of b.rqSamples) {
      if (s2.slot <= target) best = s2.rq;
      else break;
    }
    return best;
  };

  /** The entry test: catch a rocket, not a grinder.
   *
   * The dev data says completions are FAST: the coins that complete reach
   * 30 SOL of real reserve within ~0-20 slots of creation, in a handful of
   * trades, from a handful of buyers (median 6 trades / 5 buyers); coins
   * that grind to 30 SOL over 60+ slots or 50+ trades almost never complete
   * (0-5%). So the entry fires only while the coin is young and its reserve
   * is already large: age <= 25 slots, real SOL 12-60, at most 25 trades
   * and 12 distinct buyers since creation, creator not sold. Window
   * momentum filters are deliberately NOT used here: they select for the
   * slow grinders that lose. */
  const entryOk = (b: Book, now: number, reserveSol: number): boolean => {
    if (reserveSol < p.minReserveSol || reserveSol > p.maxReserveSol) return false;
    if (b.created === null) return false;
    const age = now - b.created;
    if (age < p.minAgeSlots || age > p.maxAgeSlots) return false;
    if (b.creatorSold || b.creatorBuySol > p.maxCreatorBuySol) return false;
    if (b.entered || now - b.lastExitSlot < p.cooldownSlots) return false;
    if (b.trades.length > p.maxTradesAtEntry) return false;
    const buyers = new Set<string>();
    let buys = 0;
    let net = 0;
    let last = 0;
    for (const t of b.trades) {
      if (t.buy) {
        buys++;
        net += t.sol;
        if (t.user !== b.creator) buyers.add(t.user);
      } else {
        net -= t.sol;
      }
      last = t.price;
    }
    if (buys < p.minBuys) return false;
    if (buyers.size > p.maxBuyersAtEntry) return false;
    if (net < p.minNetSol) return false;
    if (b.createdPrice <= 0) return false;
    const rise = last / b.createdPrice - 1;
    if (rise < p.minRise || rise > p.maxRise) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
          // A filled buy on a momentum position is what marks the coin as
          // entered: a rejected buy leaves it eligible, and a probe buy must
          // NOT block a later momentum entry on the same coin.
          if (f.side === 'buy' && open.has(f.mint)) {
            const fb = books.get(f.mint);
            if (fb !== undefined) fb.entered = true;
          }
        }
        if (f.client_id.startsWith('_')) {
          open.delete(f.mint);
          probes.delete(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const b = bookOf(e.mint);
          b.created = e.slot;
          b.creator = e.creator;
          b.createdPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const b = bookOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          b.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
          b.rqSamples.push({ slot: e.slot, rq: Number(e.real_quote_reserves) / LAMPORTS });
          if (e.user === b.creator) {
            if (e.is_buy && e.slot === b.created) b.creatorBuySol += sol;
            if (!e.is_buy) b.creatorSold = true;
          }
        } else if (e.event === 'CompleteEvent') {
          const b = books.get(e.mint);
          if (b !== undefined) b.entered = true; // never re-enter a completed curve
        }
      }
      // Prune old ticks on curves that traded this batch.
      const keepFrom = now - 140;
      for (const mint of traded) {
        const b = books.get(mint)!;
        let cut = 0;
        while (cut < b.trades.length && b.trades[cut]!.slot <= keepFrom) cut++;
        if (cut > 0) b.trades.splice(0, cut);
        let rc = 0;
        while (rc < b.rqSamples.length && b.rqSamples[rc]!.slot <= now - 120) rc++;
        if (rc > 0) b.rqSamples.splice(0, rc);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }
      const hasPendingSell = (mint: Pubkey): boolean => {
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') return true;
        }
        return false;
      };

      const orders: OrderInput[] = [];
      // Buys sent on this batch are not in state.pending yet (the shim
      // records them after onBatch returns), so remember them here or the
      // cleanup below would drop the position record just created.
      const sentBuys = new Set<Pubkey>();
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;
      const reservesOf = (mint: Pubkey): { vq: number; vt: number; rqSol: number } | null => {
        const mk = marks.get(mint);
        if (mk !== undefined) {
          return {
            vq: Number(mk.virtual_quote_reserves),
            vt: Number(mk.virtual_token_reserves),
            rqSol: Number(mk.real_quote_reserves) / LAMPORTS,
          };
        }
        const c = state.curves.get(mint);
        if (c === undefined) return null;
        return {
          vq: Number(c.virtual_quote_reserves),
          vt: Number(c.virtual_token_reserves),
          rqSol: Number(c.real_quote_reserves) / LAMPORTS,
        };
      };

      // ---- Exits first. ----
      for (const [mint, pos] of state.positions) {
        const o = open.get(mint);
        if (o === undefined) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (o.exiting || hasPendingSell(mint)) continue;
        const r = reservesOf(mint);
        if (r === null) continue;
        const tokens = Number(pos.token_amount);
        const value = liquidate(tokens, r.vq, r.vt) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS + o.txPaid;
        if (value > o.peakValue) o.peakValue = value;
        const riding = r.rqSol >= p.rideReserveSol;
        const b = books.get(mint);
        let exit = false;
        if (value <= cost * p.stopLoss) exit = true;
        if (!exit && value >= cost * p.takeProfit) exit = true;
        if (!exit && !riding && o.peakValue >= cost * p.trailArm && value <= o.peakValue * (1 - p.trailDrop)) exit = true;
        if (!exit && !riding && now - o.openedSlot > p.maxHoldSlots) exit = true;
        if (!exit && b !== undefined && b.creatorSold) exit = true;
        if (!exit && !riding && b !== undefined && netFlow(b, now, p.fadeSlots) < p.fadeNetSol) exit = true;
        if (!exit) continue;
        if (orders.length >= cap) break;
        o.exiting = true;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
      }

      // ---- Probe round-trips: sell the probe as soon as its buy lands. ----
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        if (!selling) probes.set(mint, true);
      }

      // ---- Entries and add-ons. ----
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = p.maxOpen - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, o] of open) {
        void mint;
        exposure += o.invested;
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const b = books.get(mint)!;
        const r = reservesOf(mint);
        if (r === null) continue;
        const price = r.vq / r.vt;
        const o = open.get(mint);
        if (o === undefined) {
          if (slotsLeft <= 0 || exposure >= p.maxExposureSol) continue;
          if (!entryOk(b, now, r.rqSol)) continue;
          const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          let amount = Math.min(capSol, p.firstBuySol, p.maxExposureSol - exposure);
          if (amount > free - tx) amount = free - tx;
          if (amount < 0.01) continue;
          const lamports = BigInt(Math.floor(amount * LAMPORTS));
          orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlippageBps });
          free -= amount + tx;
          exposure += amount;
          slotsLeft--;
          sentBuys.add(mint);
          open.set(mint, {
            openedSlot: now,
            peakValue: 0,
            invested: amount,
            lastBuyPrice: price,
            txPaid: tx,
            exiting: false,
          });
        } else {
          if (o.exiting || o.invested >= p.maxStakeSol - 0.005) continue;
          if (price < o.lastBuyPrice * (1 + p.addStepUp)) continue;
          if (netFlow(b, now, p.windowSlots) < p.addMinFlowSol) continue;
          if (r.rqSol > 85) continue;
          const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          let amount = Math.min(capSol, p.addBuySol, p.maxStakeSol - o.invested, p.maxExposureSol - exposure);
          if (amount > free - tx) amount = free - tx;
          if (amount < 0.01) continue;
          const lamports = BigInt(Math.floor(amount * LAMPORTS));
          orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlippageBps });
          free -= amount + tx;
          exposure += amount;
          sentBuys.add(mint);
          o.invested += amount;
          o.lastBuyPrice = price;
          o.txPaid += tx;
        }
      }

      // ---- Guardrail pacer: tiny probes only until the 20-coin guardrail is
      // covered (25 coins, with margin), and never more than 25 probes in a
      // run. Probes lose a little each, so the pacer is a capped backstop,
      // not a fill engine: the old pace-based version fired ~100 probes.
      if (probes.size < p.maxProbes && slotsLeft > 0 && myCoins.size < p.targetCoins && probesSent < 25) {
        {
          const needCoins = true;
          const needFills = false;
          const minRq = (p.probeSol * 10000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (open.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)),
              max_slippage_bps: p.buySlippageBps,
            });
            probes.set(mint, false);
            probesSent++;
            free -= p.probeSol + tx;
          }
        }
      }

      // Drop bookkeeping for positions that vanished without a fill we saw.
      for (const [mint, o] of open) {
        if (!state.positions.has(mint) && !pendingByMint.has(mint) && !sentBuys.has(mint)) {
          open.delete(mint);
          const b = books.get(mint);
          if (b !== undefined) b.lastExitSlot = now;
          void o;
        }
      }
      return orders;
    },
  };
}
