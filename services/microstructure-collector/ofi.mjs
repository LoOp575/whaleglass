import { bestBidAsk } from './book.mjs';

const n = (value) => Number(value);

export function eventOfi(previous, current) {
  const bp0 = previous.bestBid ? n(previous.bestBid.price) : null;
  const bq0 = previous.bestBid ? n(previous.bestBid.qty) : 0;
  const ap0 = previous.bestAsk ? n(previous.bestAsk.price) : null;
  const aq0 = previous.bestAsk ? n(previous.bestAsk.qty) : 0;
  const bp1 = current.bestBid ? n(current.bestBid.price) : null;
  const bq1 = current.bestBid ? n(current.bestBid.qty) : 0;
  const ap1 = current.bestAsk ? n(current.bestAsk.price) : null;
  const aq1 = current.bestAsk ? n(current.bestAsk.qty) : 0;

  if ([bp0, ap0, bp1, ap1].some((v) => v === null || !Number.isFinite(v))) {
    throw new Error('OFI requires valid best bid and ask before and after the event');
  }

  const bidFlow = bp1 > bp0 ? bq1 : bp1 === bp0 ? bq1 - bq0 : -bq0;
  const askFlow = ap1 < ap0 ? -aq1 : ap1 === ap0 ? aq0 - aq1 : aq0;
  return { bidFlow, askFlow, ofi: bidFlow + askFlow };
}

export function topOfBookFeatures(book) {
  const { bestBid, bestAsk } = bestBidAsk(book);
  if (!bestBid || !bestAsk) throw new Error('Cannot calculate features from an empty book');
  const bid = n(bestBid.price), ask = n(bestAsk.price);
  const bidQty = n(bestBid.qty), askQty = n(bestAsk.qty);
  if (!(bid < ask) || bidQty <= 0 || askQty <= 0) throw new Error('Cannot calculate features from an invalid book');
  const mid = (bid + ask) / 2;
  const totalQty = bidQty + askQty;
  const imbalance = (bidQty - askQty) / totalQty;
  const microPrice = (ask * bidQty + bid * askQty) / totalQty;
  return {
    bestBid: bestBid.price,
    bestBidQty: bestBid.qty,
    bestAsk: bestAsk.price,
    bestAskQty: bestAsk.qty,
    mid,
    spread: ask - bid,
    imbalance,
    microPrice,
    microPriceGap: microPrice - mid,
    topDepth: totalQty,
  };
}

export function createOfiWindow(windowMs = 60000) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('windowMs must be positive');
  return { windowMs, events: [], sumOfi: 0, sumDepth: 0 };
}

export function pushOfiWindow(window, timestamp, ofi, topDepth) {
  if (!Number.isFinite(timestamp) || !Number.isFinite(ofi) || !Number.isFinite(topDepth) || topDepth <= 0) {
    throw new Error('Invalid OFI window input');
  }
  const item = { timestamp, ofi, topDepth };
  window.events.push(item);
  window.sumOfi += ofi;
  window.sumDepth += topDepth;
  const cutoff = timestamp - window.windowMs;
  while (window.events.length && window.events[0].timestamp < cutoff) {
    const old = window.events.shift();
    window.sumOfi -= old.ofi;
    window.sumDepth -= old.topDepth;
  }
  const avgDepth = window.events.length ? window.sumDepth / window.events.length : 0;
  return {
    ofiSum: window.sumOfi,
    eventCount: window.events.length,
    averageTopDepth: avgDepth,
    normalizedOfi: avgDepth > 0 ? window.sumOfi / avgDepth : null,
  };
}

export function calculateEventFeatures(book, event, receivedAt, window) {
  const before = topOfBookFeatures(book);
  const previous = bestBidAsk(book);
  const { applyFuturesDepthEvent } = globalThis.__microstructureBookFunctions || {};
  if (!applyFuturesDepthEvent) throw new Error('Book event applier was not injected');
  const applied = applyFuturesDepthEvent(book, event, receivedAt);
  if (!applied.applied) return { applied, features: null };
  const after = topOfBookFeatures(book);
  const current = bestBidAsk(book);
  const flow = eventOfi(previous, current);
  const rolling = pushOfiWindow(window, receivedAt, flow.ofi, after.topDepth);
  return {
    applied,
    features: {
      symbol: book.symbol,
      eventTime: Number(event.E) || null,
      transactionTime: Number(event.T) || null,
      receivedAt,
      updateId: Number(event.u),
      ...after,
      bidFlow: flow.bidFlow,
      askFlow: flow.askFlow,
      ofi: flow.ofi,
      ...rolling,
    },
  };
}
