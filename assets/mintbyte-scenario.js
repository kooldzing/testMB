/*
 * MintbyteScenario â€” deterministic, local DEMO pool balances, never real funds.
 * The input budget is the complete order total in SOL; USD values are a scripted
 * pool balance, not profit, a token price, a market quote, or a return estimate.
 *
 * targetBand(budgetSol) -> {minUsd, maxUsd, effectiveBudgetSol}
 * timing(seed) -> seeded 3â€“6 minute rise, 15â€“20 second slow fall, 60 second fast fall
 * create({budgetSol, seed, now, riseMs?, slowFallMs?, fastFallMs?, fallMs?,
 *         referenceSolUsd=null}) -> JSON-serializable state
 * Explicit fallMs is supported for fixtures: 20% slow, 80% fast unless both
 * stages are supplied. Production defaults always keep the fast stage at 60s.
 * advance(state, now), setRate(state, rate), release(state, now) -> state
 * reserve(state, now) -> {state, ok, reason}
 * withdraw(state, now) -> {state, ok, amountUsd, amountSol, reason}
 * restore(raw, {budgetSol, seed, now}) -> validated/resumed state or null
 *
 * v3 history contains actual seeded trade events with at/usd plus elapsedMs,
 * kind, side, amountUsd and eventId. advance() never invents polling samples.
 * v1/v2 history is retained as an anchored prefix during migration.
 * All operations are immutable. The first positive SOL/USD reference is frozen
 * solely for the simulated withdrawal conversion. A reservation freezes elapsed
 * scenario time; cancel/reload releases it without charging the frozen interval.
 * Budgets below 2.5 SOL decline to zero over 10 seconds, without a rise stage.
 * This budget rule uses real elapsed time, including a reload or hidden tab.
 * It is a local simulation
 * rule, never a blockchain liquidation or a statement about actual funds.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MintbyteScenario = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = 3;
  const MAX_HISTORY = 4800;
  const MIN_DEMO_BUDGET_SOL = 2.5;
  const LOW_BUDGET_REASON = 'budget_below_minimum';
  const BUDGET_FALL_MS = 10000;
  const BUDGET_POINT_MS = 250;
  const PHASES = new Set(['rising', 'falling', 'liquidated', 'withdrawn']);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const positive = value => finite(value) && value > 0;
  const validTime = value => finite(value) && value >= 0;
  const terminal = state => state.phase === 'liquidated' || state.phase === 'withdrawn';
  const cents = value => Math.round(value * 100) / 100;

  function hash(text) {
    let value = 2166136261;
    for (let index = 0; index < text.length; index++) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16777619);
    }
    value ^= value >>> 16;
    value = Math.imul(value, 0x7feb352d);
    value ^= value >>> 15;
    value = Math.imul(value, 0x846ca68b);
    return (value ^ (value >>> 16)) >>> 0;
  }

  function targetBand(budgetSol) {
    if (!finite(budgetSol) || budgetSol < 0) throw new TypeError('Invalid order total');
    const effectiveBudgetSol = Math.min(20, budgetSol);
    if (effectiveBudgetSol < 3) return {minUsd: 25, maxUsd: 30, effectiveBudgetSol};
    const progress = (effectiveBudgetSol - 3) / 17;
    return {
      minUsd: 600 + progress * 18900,
      maxUsd: 700 + progress * 19800,
      effectiveBudgetSol
    };
  }

  function peakFor(budgetSol, seed) {
    const band = targetBand(budgetSol);
    const minimum = Math.ceil(band.minUsd * 100);
    const maximum = Math.floor(band.maxUsd * 100);
    let amount = minimum + hash(seed + ':' + band.effectiveBudgetSol) % (maximum - minimum + 1);
    // Keep cents visible instead of choosing a round, apparently promised amount.
    if (amount % 100 === 0) amount += amount < maximum ? 1 : -1;
    return amount / 100;
  }

  function timing(seed) {
    if (typeof seed !== 'string' || !seed.length) throw new TypeError('A stable calculation seed is required');
    const riseMs = 180000 + hash(seed + ':rise-duration') % 180001;
    const slowFallMs = 15000 + hash(seed + ':slow-fall-duration') % 5001;
    const fastFallMs = 60000;
    return {riseMs, slowFallMs, fastFallMs, fallMs: slowFallMs + fastFallMs};
  }

  function declineStageAt(state, elapsedMs) {
    if (elapsedMs < state.riseMs || elapsedMs >= state.riseMs + state.fallMs) return null;
    return elapsedMs < state.riseMs + state.slowFallMs ? 'slow' : 'fast';
  }

  function fastLoss(progress) {
    // A nonzero initial slope makes the fast stage immediately faster than the
    // slow one; the power term then accelerates the decline until exact zero.
    return 0.3 * progress + 0.7 * Math.pow(progress, 2.4);
  }

  function v2BalanceAt(state, elapsedMs) {
    if (elapsedMs >= state.riseMs + state.fallMs) return 0;
    if (elapsedMs >= state.riseMs) {
      const fallingMs = elapsedMs - state.riseMs;
      const remaining = fallingMs < state.slowFallMs
        ? 1 - 0.05 * Math.pow(fallingMs / state.slowFallMs, 1.2)
        : 0.95 * (1 - fastLoss((fallingMs - state.slowFallMs) / state.fastFallMs));
      // Rounding must not produce a zero balance before the terminal boundary.
      return Math.max(0.01, cents(state.peakUsd * remaining));
    }
    const progress = elapsedMs / state.riseMs;
    const waveA = (hash(state.seed + ':rise-a') / 4294967295 - 0.5) * 0.5;
    const waveB = (hash(state.seed + ':rise-b') / 4294967295 - 0.5) * 0.24;
    // The derivative is >= 1 - .25 - .12, so this seeded variation never
    // introduces an accidental downward move before the scripted peak.
    const shaped = progress + waveA * Math.sin(2 * Math.PI * progress) / (2 * Math.PI)
      + waveB * Math.sin(6 * Math.PI * progress) / (6 * Math.PI);
    return cents(state.peakUsd * Math.max(0, Math.min(1, shaped)));
  }

  function legacyBalanceAt(state, elapsedMs) {
    if (elapsedMs >= state.riseMs + state.fallMs) return 0;
    if (elapsedMs >= state.riseMs) {
      const progress = (elapsedMs - state.riseMs) / state.fallMs;
      return Math.max(0.01, cents(state.peakUsd * (1 - Math.pow(progress, 2.4))));
    }
    return v2BalanceAt(state, elapsedMs);
  }

  // Only observed events are serialized. Future events are reproducible from
  // the seed and cached privately, so polling frequency cannot change the run.
  const trajectoryCache = new Map();

  function randomFor(seed) {
    let value = hash(seed);
    return () => {
      value = (value + 0x6d2b79f5) >>> 0;
      let next = Math.imul(value ^ value >>> 15, 1 | value);
      next ^= next + Math.imul(next ^ next >>> 7, 61 | next);
      return ((next ^ next >>> 14) >>> 0) / 4294967296;
    };
  }

  function trajectory(state) {
    const anchor = state.trajectoryAnchor;
    const key = JSON.stringify([state.seed, state.peakUsd, state.riseMs, state.slowFallMs,
      state.fastFallMs, anchor && anchor.elapsedMs, anchor && anchor.usd]);
    if (trajectoryCache.has(key)) return trajectoryCache.get(key);
    const origin = anchor ? anchor.elapsedMs : 0;
    const initialUsd = anchor ? anchor.usd : 0;
    const duration = state.riseMs + state.fallMs;
    const boundaries = [state.riseMs, state.riseMs + state.slowFallMs, duration];
    const values = [state.peakUsd, cents(state.peakUsd * 0.95), 0];
    const events = [];
    let previousUsd = initialUsd;
    let ordinal = 0;
    let stageStart = origin;
    const add = (elapsedMs, usd, kind) => {
      const delta = cents(usd - previousUsd);
      if (kind === 'trade' && delta === 0) return;
      events.push({elapsedMs, usd, kind, side: delta > 0 ? 'BUY' : delta < 0 ? 'SELL' : null,
        amountUsd: Math.abs(delta), eventId: 'v3:' + (++ordinal)});
      previousUsd = usd;
    };
    for (let stage = 0; stage < boundaries.length; stage++) {
      const end = boundaries[stage];
      if (end <= origin) continue;
      const stageLength = end - stageStart;
      const random = randomFor(key + ':stage:' + stage);
      const anchorCorrection = previousUsd / state.peakUsd - v2BalanceAt(state, stageStart) / state.peakUsd;
      let elapsedMs = stageStart;
      let noise = 0, drift = 0;
      while (true) {
        // Subsecond bursts, quiet gaps and occasional larger individual moves
        // share no fixed BUY/SELL pattern. The lower bound limits path size even
        // for deliberately long fixture durations.
        const gap = Math.ceil(Math.max(180, stageLength / 700)) + Math.floor(Math.pow(random(), 2) * 2600)
          + (random() < 0.06 ? Math.floor(random() * 2200) : 0);
        elapsedMs = Math.min(end, elapsedMs + gap);
        if (elapsedMs >= end) break;
        const progress = (elapsedMs - stageStart) / stageLength;
        drift = drift * 0.87 + (random() - 0.5) * 0.24;
        const shockSize = random() < 0.09 ? 1.55 : 0.58;
        noise = noise * 0.76 + (random() - 0.5) * shockSize + drift * 0.24;
        const baseline = v2BalanceAt(state, elapsedMs) / state.peakUsd
          + anchorCorrection * (1 - progress);
        // A logistic bridge guarantees the peak is unique without clipping a
        // noisy line against a flat ceiling. Near stage boundaries, ease the
        // disturbance away so the exact milestones do not cause discontinuity.
        const bounded = Math.min(1 - 1e-9, Math.max(1e-9, baseline));
        const edge = Math.min(1, progress * 12, (1 - progress) * 12);
        const ratio = 1 / (1 + Math.exp(-(Math.log(bounded / (1 - bounded)) + noise * edge * (stage === 2 ? 1.65 : 1))));
        const usd = Math.max(0.01, Math.min(cents(state.peakUsd - 0.01), cents(state.peakUsd * ratio)));
        add(elapsedMs, usd, 'trade');
      }
      add(end, values[stage], 'boundary');
      stageStart = end;
    }
    if (trajectoryCache.size >= 32) trajectoryCache.delete(trajectoryCache.keys().next().value);
    trajectoryCache.set(key, events);
    return events;
  }

  function eventBalanceAt(state, elapsedMs) {
    let usd = state.trajectoryAnchor ? state.trajectoryAnchor.usd : 0;
    for (const event of trajectory(state)) {
      if (event.elapsedMs > elapsedMs) break;
      usd = event.usd;
    }
    return usd;
  }

  function appendPoint(history, point, peakUsd) {
    const next = history.concat(point);
    if (next.length <= MAX_HISTORY) return next;
    const first = next[0];
    const peak = next.find(entry => entry.usd === peakUsd);
    const prefix = peak && peak !== first ? [first, peak] : [first];
    return prefix.concat(next.slice(-(MAX_HISTORY - prefix.length)));
  }

  function historyDigest(history) {
    return hash(JSON.stringify(history.map(point => [point.at, point.usd]))).toString(16);
  }

  function budgetFallPoints(fall, elapsedMs) {
    const points = [{at: fall.startedAt, usd: fall.fromUsd, elapsedMs: fall.sourceElapsedMs,
      kind: 'budget-fall-start', side: null, amountUsd: 0, eventId: 'budget-fall:0'}];
    let previous = fall.fromUsd;
    for (let step = 1; step <= Math.floor(elapsedMs / BUDGET_POINT_MS); step++) {
      const offset = step * BUDGET_POINT_MS;
      const usd = offset === BUDGET_FALL_MS ? 0 : Math.max(0.01, cents(fall.fromUsd * (1 - offset / BUDGET_FALL_MS)));
      points.push({at: fall.startedAt + offset, usd, elapsedMs: fall.sourceElapsedMs + offset,
        kind: 'budget-fall', side: null, amountUsd: cents(previous - usd), eventId: 'budget-fall:' + step});
      previous = usd;
    }
    return points;
  }

  function beginBudgetFall(state, now) {
    if (state.budgetSol >= MIN_DEMO_BUDGET_SOL || terminal(state) || state.budgetFall) return state;
    const startedAt = Math.max(state.lastAt, now);
    const budgetFall = {version: 1, durationMs: BUDGET_FALL_MS, startedAt,
      fromUsd: state.balanceUsd > 0 ? state.balanceUsd : state.peakUsd,
      sourceElapsedMs: state.elapsedMs, sourceLastAt: state.lastAt, sourceBalanceUsd: state.balanceUsd,
      prefixLength: state.history.length, elapsedMs: 0};
    return {...state, lastAt: startedAt, phase: 'falling', declineStage: 'fast',
      balanceUsd: budgetFall.fromUsd, reserved: false, budgetFall,
      history: state.history.concat(budgetFallPoints(budgetFall, 0))};
  }

  function advanceBudgetFall(state, now) {
    if (terminal(state) || now <= state.lastAt) return state;
    const elapsedMs = Math.min(BUDGET_FALL_MS, now - state.budgetFall.startedAt);
    const budgetFall = {...state.budgetFall, elapsedMs};
    const points = budgetFallPoints(budgetFall, elapsedMs);
    const ended = elapsedMs === BUDGET_FALL_MS;
    return {...state, budgetFall, elapsedMs: budgetFall.sourceElapsedMs + elapsedMs,
      lastAt: now, phase: ended ? 'liquidated' : 'falling', declineStage: ended ? null : 'fast',
      balanceUsd: points[points.length - 1].usd, reserved: false,
      ...(ended ? {liquidationReason: LOW_BUDGET_REASON} : {}),
      history: state.history.slice(0, budgetFall.prefixLength).concat(points)};
  }

  function create(options) {
    if (!options || typeof options.seed !== 'string' || !options.seed.length || !validTime(options.now)) {
      throw new TypeError('A stable calculation seed and timestamp are required');
    }
    const {budgetSol, seed, now, referenceSolUsd = null} = options;
    const defaults = timing(seed);
    const riseMs = options.riseMs ?? defaults.riseMs;
    const customTotal = options.fallMs !== undefined && options.slowFallMs === undefined && options.fastFallMs === undefined;
    const slowFallMs = customTotal ? options.fallMs * 0.2 : options.slowFallMs ?? defaults.slowFallMs;
    const fastFallMs = customTotal ? options.fallMs - slowFallMs : options.fastFallMs ?? defaults.fastFallMs;
    const fallMs = slowFallMs + fastFallMs;
    const band = targetBand(budgetSol);
    if (!positive(riseMs) || !positive(slowFallMs) || !positive(fastFallMs) || !finite(riseMs + fallMs)
      || (options.fallMs !== undefined && (!positive(options.fallMs) || Math.abs(options.fallMs - fallMs) > 0.000001))
      || (referenceSolUsd !== null && !positive(referenceSolUsd))) {
      throw new TypeError('Invalid duration or reference rate');
    }
    const state = {
      version: VERSION,
      seed,
      budgetSol,
      effectiveBudgetSol: band.effectiveBudgetSol,
      peakUsd: peakFor(budgetSol, seed),
      elapsedMs: 0,
      lastAt: now,
      phase: 'rising',
      declineStage: null,
      balanceUsd: 0,
      withdrawnUsd: 0,
      reserved: false,
      riseMs,
      slowFallMs,
      fastFallMs,
      fallMs,
      referenceSolUsd,
      trajectoryAnchor: null,
      history: [{at: now, usd: 0, elapsedMs: 0, kind: 'boundary', side: null, amountUsd: 0, eventId: 'v3:0'}]
    };
    return beginBudgetFall(state, now);
  }

  function advance(state, now) {
    if (!validTime(now)) throw new TypeError('Invalid timestamp');
    state = beginBudgetFall(state, now);
    if (state.budgetFall) return advanceBudgetFall(state, now);
    if (terminal(state) || state.reserved || now <= state.lastAt) return state;
    const duration = state.riseMs + state.fallMs;
    const elapsedMs = Math.min(duration, state.elapsedMs + (now - state.lastAt));
    let history = state.history;
    let balanceUsd = state.balanceUsd;
    for (const event of trajectory(state)) {
      if (event.elapsedMs <= state.elapsedMs) continue;
      if (event.elapsedMs > elapsedMs) break;
      history = appendPoint(history, {at: state.lastAt + event.elapsedMs - state.elapsedMs, ...event}, state.peakUsd);
      balanceUsd = event.usd;
    }
    return {
      ...state,
      elapsedMs,
      lastAt: now,
      phase: elapsedMs === duration ? 'liquidated' : elapsedMs >= state.riseMs ? 'falling' : 'rising',
      declineStage: declineStageAt(state, elapsedMs),
      balanceUsd,
      history
    };
  }

  function setRate(state, rate) {
    if (state.referenceSolUsd !== null || !positive(rate) || terminal(state)) return state;
    return {...state, referenceSolUsd: rate};
  }

  function reserve(state, now) {
    state = advance(state, now);
    const reason = terminal(state) ? 'terminal'
      : state.budgetFall ? 'liquidating'
      : state.reserved ? 'already_reserved'
        : state.balanceUsd <= 0 ? 'empty_balance'
          : !positive(state.referenceSolUsd) ? 'rate_unavailable' : null;
    return reason ? {state, ok: false, reason} : {state: {...state, reserved: true}, ok: true, reason: null};
  }

  function release(state, now) {
    if (!validTime(now)) throw new TypeError('Invalid timestamp');
    if (state.budgetSol < MIN_DEMO_BUDGET_SOL && !terminal(state)) return advance(state, now);
    if (!state.reserved || terminal(state)) return state;
    return {...state, reserved: false, lastAt: Math.max(state.lastAt, now)};
  }

  function withdraw(state, now) {
    if (!validTime(now)) throw new TypeError('Invalid timestamp');
    if (state.budgetSol < MIN_DEMO_BUDGET_SOL && !terminal(state)) state = advance(state, now);
    const reason = terminal(state) ? 'terminal'
      : state.budgetFall ? 'liquidating'
      : !state.reserved ? 'not_reserved'
        : state.balanceUsd <= 0 ? 'empty_balance'
          : !positive(state.referenceSolUsd) ? 'rate_unavailable' : null;
    if (reason) return {state, ok: false, amountUsd: 0, amountSol: 0, reason};
    const amountUsd = state.balanceUsd;
    const amountSol = amountUsd / state.referenceSolUsd;
    const lastAt = Math.max(state.lastAt, now);
    return {
      state: {
        ...state,
        lastAt,
        phase: 'withdrawn',
        declineStage: null,
        balanceUsd: 0,
        withdrawnUsd: amountUsd,
        reserved: false,
        history: appendPoint(state.history, {at: lastAt, usd: 0, elapsedMs: state.elapsedMs,
          kind: 'withdrawal', side: null, amountUsd, eventId: 'withdrawal'}, state.peakUsd)
      },
      ok: true,
      amountUsd,
      amountSol,
      reason: null
    };
  }

  function validateHistory(raw, legacy) {
    let previous = null, afterPeak = false;
    const anchor = raw.trajectoryAnchor;
    const prefixLength = anchor ? anchor.historyLength : 0;
    if (!legacy && anchor && historyDigest(raw.history.slice(0, prefixLength)) !== anchor.historyDigest) return false;
    const events = legacy ? null : trajectory(raw);
    let cursor = 0;
    for (let index = 0; index < raw.history.length; index++) {
      const point = raw.history[index];
      if (!point || typeof point !== 'object' || !validTime(point.at) || point.at > raw.lastAt
        || !finite(point.usd) || point.usd < 0 || point.usd > raw.peakUsd || cents(point.usd) !== point.usd
        || (previous && point.at < previous.at)) return false;
      const withdrawalEnd = raw.phase === 'withdrawn' && index === raw.history.length - 1;
      if (legacy) {
        if (previous && !withdrawalEnd && (afterPeak ? point.usd > previous.usd : point.usd < previous.usd)) return false;
      } else if (index >= prefixLength) {
        if (withdrawalEnd) {
          if (point.kind !== 'withdrawal' || point.usd !== 0 || point.amountUsd !== raw.withdrawnUsd
            || point.eventId !== 'withdrawal' || point.side !== null || point.elapsedMs !== raw.elapsedMs) return false;
        } else if (!anchor && index === 0) {
          if (point.usd !== 0 || point.elapsedMs !== 0 || point.kind !== 'boundary'
            || point.eventId !== 'v3:0' || point.side !== null || point.amountUsd !== 0) return false;
        } else {
          const event = events[cursor++];
          if (!event || event.elapsedMs > raw.elapsedMs) return false;
          for (const field of ['usd', 'elapsedMs', 'kind', 'side', 'amountUsd', 'eventId']) {
            if (point[field] !== event[field]) return false;
          }
        }
      }
      if (point.usd === raw.peakUsd) afterPeak = true;
      previous = point;
    }
    if (!legacy && cursor < events.length && events[cursor].elapsedMs <= raw.elapsedMs) return false;
    return previous.usd === raw.balanceUsd && (raw.elapsedMs < raw.riseMs || afterPeak);
  }

  function migrateLegacy(raw) {
    let durations = {riseMs: raw.riseMs, slowFallMs: raw.slowFallMs, fastFallMs: raw.fastFallMs, fallMs: raw.fallMs};
    let elapsedMs = raw.elapsedMs;
    const expected = raw.phase === 'withdrawn' ? raw.withdrawnUsd : raw.balanceUsd;
    if (raw.version === 1) {
      durations = timing(raw.seed);
      if (raw.phase === 'liquidated') elapsedMs = durations.riseMs + durations.fallMs;
      else if (raw.elapsedMs < raw.riseMs) elapsedMs = raw.elapsedMs / raw.riseMs * durations.riseMs;
      else {
        const lost = 1 - expected / raw.peakUsd;
        if (lost <= 0.05) elapsedMs = durations.riseMs + durations.slowFallMs * Math.pow(Math.max(0, lost) / 0.05, 1 / 1.2);
        else {
          const fastProgressLoss = (lost - 0.05) / 0.95;
          let low = 0, high = 1;
          for (let index = 0; index < 60; index++) {
            const middle = (low + high) / 2;
            if (fastLoss(middle) < fastProgressLoss) low = middle; else high = middle;
          }
          elapsedMs = durations.riseMs + durations.slowFallMs + durations.fastFallMs * (low + high) / 2;
        }
      }
    }
    const history = raw.history.map(point => ({at: point.at, usd: point.usd}));
    return {
      version: VERSION, seed: raw.seed, budgetSol: raw.budgetSol, effectiveBudgetSol: raw.effectiveBudgetSol,
      peakUsd: raw.peakUsd, elapsedMs, lastAt: raw.lastAt, phase: raw.phase,
      balanceUsd: raw.balanceUsd, withdrawnUsd: raw.withdrawnUsd, reserved: raw.reserved,
      ...durations, declineStage: terminal(raw) ? null : declineStageAt(durations, elapsedMs),
      referenceSolUsd: raw.referenceSolUsd, history,
      trajectoryAnchor: {elapsedMs, usd: expected, historyLength: history.length,
        historyDigest: historyDigest(history), legacyVersion: raw.version}
    };
  }

  function validateStoredState(raw, options) {
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !options
        || ![1, 2, VERSION].includes(raw.version) || typeof raw.seed !== 'string' || !raw.seed.length
        || raw.seed !== options.seed || raw.budgetSol !== options.budgetSol || !validTime(options.now)
        || !finite(raw.budgetSol) || raw.budgetSol < 0
        || raw.effectiveBudgetSol !== Math.min(20, raw.budgetSol)
        || raw.peakUsd !== peakFor(raw.budgetSol, raw.seed)
        || !positive(raw.riseMs) || !positive(raw.fallMs) || !finite(raw.riseMs + raw.fallMs)
        || !finite(raw.elapsedMs) || raw.elapsedMs < 0 || raw.elapsedMs > raw.riseMs + raw.fallMs
        || !validTime(raw.lastAt) || !PHASES.has(raw.phase) || typeof raw.reserved !== 'boolean'
        || !finite(raw.balanceUsd) || raw.balanceUsd < 0 || raw.balanceUsd > raw.peakUsd
        || !finite(raw.withdrawnUsd) || raw.withdrawnUsd < 0 || raw.withdrawnUsd > raw.peakUsd
        || (raw.referenceSolUsd !== null && !positive(raw.referenceSolUsd))
        || !Array.isArray(raw.history) || !raw.history.length || raw.history.length > MAX_HISTORY) return null;
      if (raw.version !== 1 && (!positive(raw.slowFallMs) || !positive(raw.fastFallMs)
        || Math.abs(raw.slowFallMs + raw.fastFallMs - raw.fallMs) > 0.000001
        || raw.declineStage !== (terminal(raw) ? null : declineStageAt(raw, raw.elapsedMs)))) return null;

      const legacy = raw.version !== VERSION;
      if (!legacy && raw.trajectoryAnchor !== null) {
        const anchor = raw.trajectoryAnchor;
        if (!anchor || typeof anchor !== 'object' || ![1, 2].includes(anchor.legacyVersion)
          || !validTime(anchor.elapsedMs) || anchor.elapsedMs > raw.elapsedMs
          || !finite(anchor.usd) || anchor.usd < 0 || anchor.usd > raw.peakUsd || cents(anchor.usd) !== anchor.usd
          || !Number.isInteger(anchor.historyLength) || anchor.historyLength < 1 || anchor.historyLength > raw.history.length
          || typeof anchor.historyDigest !== 'string') return null;
      }
      const duration = raw.riseMs + raw.fallMs;
      const expected = raw.version === 1 ? legacyBalanceAt(raw, raw.elapsedMs)
        : raw.version === 2 ? v2BalanceAt(raw, raw.elapsedMs) : eventBalanceAt(raw, raw.elapsedMs);
      if (raw.phase === 'withdrawn') {
        if (raw.reserved || raw.balanceUsd !== 0 || raw.withdrawnUsd <= 0
          || raw.withdrawnUsd !== expected || !positive(raw.referenceSolUsd) || raw.elapsedMs === duration) return null;
      } else {
        if (raw.withdrawnUsd !== 0 || raw.balanceUsd !== expected) return null;
        const phase = raw.elapsedMs === duration ? 'liquidated' : raw.elapsedMs >= raw.riseMs ? 'falling' : 'rising';
        if (raw.phase !== phase || (raw.reserved && (terminal(raw) || raw.balanceUsd <= 0 || !positive(raw.referenceSolUsd)))) return null;
      }
      if (!validateHistory(raw, legacy)) return null;

      // Whitelist fields: persisted properties never become UI instructions.
      let state = legacy ? migrateLegacy(raw) : {
        version: VERSION, seed: raw.seed, budgetSol: raw.budgetSol, effectiveBudgetSol: raw.effectiveBudgetSol,
        peakUsd: raw.peakUsd, elapsedMs: raw.elapsedMs, lastAt: raw.lastAt, phase: raw.phase,
        balanceUsd: raw.balanceUsd, withdrawnUsd: raw.withdrawnUsd, reserved: raw.reserved,
        riseMs: raw.riseMs, slowFallMs: raw.slowFallMs, fastFallMs: raw.fastFallMs,
        fallMs: raw.fallMs, declineStage: raw.declineStage, referenceSolUsd: raw.referenceSolUsd,
        trajectoryAnchor: raw.trajectoryAnchor && {...raw.trajectoryAnchor},
        history: raw.history.map((point, index) => raw.trajectoryAnchor && index < raw.trajectoryAnchor.historyLength
          ? {at: point.at, usd: point.usd}
          : {at: point.at, usd: point.usd, elapsedMs: point.elapsedMs, kind: point.kind,
            side: point.side, amountUsd: point.amountUsd, eventId: point.eventId})
      };
      return state;
    } catch (_) {
      return null;
    }
  }

  function restore(raw, options) {
    try {
      let state;
      if (raw && Object.prototype.hasOwnProperty.call(raw, 'budgetFall')) {
        return restoreBudgetFall(raw, options);
      }
      if (raw && Object.prototype.hasOwnProperty.call(raw, 'liquidationReason')) {
        if (raw.version !== VERSION || raw.liquidationReason !== LOW_BUDGET_REASON
          || !finite(raw.budgetSol) || raw.budgetSol < 0 || raw.budgetSol >= MIN_DEMO_BUDGET_SOL
          || raw.phase !== 'liquidated' || raw.balanceUsd !== 0 || raw.withdrawnUsd !== 0
          || raw.reserved !== false || raw.declineStage !== null
          || !Array.isArray(raw.history) || raw.history.length < 2 || raw.history.length > MAX_HISTORY + 1) return null;
        const end = raw.history[raw.history.length - 1];
        if (!end || end.kind !== 'budget-liquidation' || end.eventId !== 'budget-liquidation'
          || end.at !== raw.lastAt || end.elapsedMs !== raw.elapsedMs || end.usd !== 0
          || end.side !== null || !finite(end.amountUsd) || end.amountUsd < 0) return null;
        // Validate the original observed state with the unchanged strict
        // validator before migrating this old marker into a gradual decline.
        // A marker alone cannot turn forged balances/history into valid data.
        const prefix = {...raw,
          phase: raw.elapsedMs >= raw.riseMs ? 'falling' : 'rising',
          declineStage: declineStageAt(raw, raw.elapsedMs),
          balanceUsd: end.amountUsd,
          history: raw.history.slice(0, -1)};
        delete prefix.liquidationReason;
        state = validateStoredState(prefix, options);
        if (!state) return null;
        // The previous patch incorrectly ended this demo immediately. Only
        // that strictly validated marker starts the corrected ten-second run;
        // naturally liquidated and withdrawn profiles remain terminal.
        return beginBudgetFall(state, Math.max(raw.lastAt, options.now));
      }
      state = validateStoredState(raw, options);
      if (!state) return null;
      state = beginBudgetFall(state, options.now);
      return state.reserved ? release(state, options.now) : advance(state, options.now);
    } catch (_) {
      return null;
    }
  }

  function restoreBudgetFall(raw, options) {
    const fall = raw.budgetFall;
    if (!fall || typeof fall !== 'object' || Array.isArray(fall) || raw.version !== VERSION
      || !finite(raw.budgetSol) || raw.budgetSol < 0 || raw.budgetSol >= MIN_DEMO_BUDGET_SOL
      || fall.version !== 1 || fall.durationMs !== BUDGET_FALL_MS || !validTime(fall.startedAt)
      || !validTime(fall.sourceLastAt) || fall.startedAt < fall.sourceLastAt
      || !validTime(raw.lastAt) || raw.lastAt < fall.startedAt
      || !finite(fall.sourceElapsedMs) || fall.sourceElapsedMs < 0
      || !finite(fall.sourceBalanceUsd) || fall.sourceBalanceUsd < 0
      || !finite(fall.elapsedMs) || fall.elapsedMs < 0 || fall.elapsedMs > BUDGET_FALL_MS
      || !Number.isInteger(fall.prefixLength) || fall.prefixLength < 1 || fall.prefixLength > MAX_HISTORY
      || !Array.isArray(raw.history)
      || raw.history.length !== fall.prefixLength + 1 + Math.floor(fall.elapsedMs / BUDGET_POINT_MS)
      || raw.reserved !== false || raw.withdrawnUsd !== 0) return null;
    const prefix = {...raw, lastAt: fall.sourceLastAt, elapsedMs: fall.sourceElapsedMs,
      balanceUsd: fall.sourceBalanceUsd,
      phase: fall.sourceElapsedMs >= raw.riseMs ? 'falling' : 'rising',
      declineStage: declineStageAt(raw, fall.sourceElapsedMs),
      history: raw.history.slice(0, fall.prefixLength)};
    delete prefix.budgetFall;
    delete prefix.liquidationReason;
    const source = validateStoredState(prefix, options);
    if (!source) return null;
    const expected = advanceBudgetFall(beginBudgetFall(source, fall.startedAt), raw.lastAt);
    for (const key of ['phase', 'declineStage', 'balanceUsd', 'elapsedMs', 'liquidationReason']) {
      if (raw[key] !== expected[key]) return null;
    }
    for (const key of Object.keys(expected.budgetFall)) {
      if (fall[key] !== expected.budgetFall[key]) return null;
    }
    for (let index = fall.prefixLength; index < raw.history.length; index++) {
      const point = raw.history[index];
      if (!point || typeof point !== 'object') return null;
      for (const key of ['at', 'usd', 'elapsedMs', 'kind', 'side', 'amountUsd', 'eventId']) {
        if (point[key] !== expected.history[index][key]) return null;
      }
    }
    return advanceBudgetFall(expected, options.now);
  }

  return Object.freeze({targetBand, timing, create, advance, setRate, reserve, release, withdraw, restore});
});