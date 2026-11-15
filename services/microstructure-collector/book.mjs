export function createBookState(symbol) {
  return {
    symbol,
    state: 'warming',
    reason: 'WAITING_FOR_SNAPSHOT',
    lastUpdateId: null,
    lastEventTime: null,
    lastTransactionTime: null,
    lastReceivedAt: null,
    snapshotAt: null,
    bids: new Map(),
    asks: new Map(),
    appliedEvents: 0,
    gapCount: 0,
  };
}

function loadLevels(target, rows) {
  target.clear();
  for (const row of rows ?? []) {
    if (!Array.isArray(row) || row.length < 2) throw new Error('Malformed snapshot level');
    const price = String(row[0]);
    const qty = String(row[1]);
    if (!Number.isFinite(Number(price)) || !Number.isFinite(Number(qty)) || Number(price) <= 0 || Number(qty) < 0) {
      throw new Error('Invalid snapshot price or quantity');
    }
    if (Number(qty) > 0) target.set(price, qty);
  }
}

export function loadSnapshot(book, snapshot, receivedAt = Date.now()) {
  if (!Number.isSafeInteger(Number(snapshot.lastUpdateId))) throw new Error('Invalid snapshot lastUpdateId');
  loadLevels(book.bids, snapshot.bids);
  loadLevels(book.asks, snapshot.asks);
  book.lastUpdateId = Number(snapshot.lastUpdateId);
  book.snapshotAt = receivedAt;
  book.lastReceivedAt = receivedAt;
  book.state = 'warming';
  book.reason = 'WAITING_FOR_BRIDGING_EVENT';
  const structural = isBookStructurallyValid(book);
  if (!structural.valid) throw new Error('Invalid REST snapshot: ' + structural.reason);
  return book;
}

function applyLevels(target, updates) {
  for (const row of updates ?? []) {
    if (!Array.isArray(row) || row.length < 2) throw new Error('Malformed depth update');
    const price = String(row[0]);
    const qty = String(row[1]);
    if (!Number.isFinite(Number(price)) || !Number.isFinite(Number(qty)) || Number(price) <= 0 || Number(qty) < 0) {
      throw new Error('Invalid depth price or quantity');
    }
    if (Number(qty) === 0) target.delete(price);
    else target.set(price, qty);
  }
}

export function bestBidAsk(book) {
  let bestBid = null;
  let bestAsk = null;
  for (const [price, qty] of book.bids) {
    if (Number(qty) > 0 && (bestBid === null || Number(price) > Number(bestBid.price))) {
      bestBid = { price, qty };
    }
  }
  for (const [price, qty] of book.asks) {
    if (Number(qty) > 0 && (bestAsk === null || Number(price) < Number(bestAsk.price))) {
      bestAsk = { price, qty };
    }
  }
  return { bestBid, bestAsk };
}

export function isBookStructurallyValid(book) {
  const { bestBid, bestAsk } = bestBidAsk(book);
  if (!bestBid || !bestAsk) return { valid: false, reason: 'EMPTY_BEST_LEVEL' };
  if (Number(bestBid.price) >= Number(bestAsk.price)) return { valid: false, reason: 'CROSSED_OR_LOCKED_BOOK' };
  return { valid: true, reason: null };
}

export function applyFuturesDepthEvent(book, event, receivedAt = Date.now()) {
  const U = Number(event.U);
  const u = Number(event.u);
  const pu = Number(event.pu);

  if (!Number.isSafeInteger(U) || !Number.isSafeInteger(u) || !Number.isSafeInteger(pu) || U > u) {
    return { applied: false, invalid: true, reason: 'MALFORMED_UPDATE_IDS' };
  }
  if (book.lastUpdateId === null) return { applied: false, invalid: true, reason: 'SNAPSHOT_NOT_LOADED' };

  // Old/duplicate events can arrive while a snapshot is being bridged.
  if (u <= book.lastUpdateId) {
    return { applied: false, ignored: true, reason: 'OBSOLETE_EVENT' };
  }

  // First event after a Futures snapshot must bridge its update ID. After
  // synchronization, pu must equal the final update ID of the previous event.
  const isFirstBridge = book.state !== 'valid' && (
    (U <= book.lastUpdateId && u >= book.lastUpdateId)
  );
  if (book.state !== 'valid' && !isFirstBridge) {
    return { applied: false, invalid: true, reason: 'SNAPSHOT_EVENT_GAP' };
  }
  if (book.state === 'valid' && pu !== book.lastUpdateId) {
    return { applied: false, invalid: true, reason: 'PU_SEQUENCE_GAP' };
  }

  try {
    applyLevels(book.bids, event.b);
    applyLevels(book.asks, event.a);
  } catch (error) {
    return { applied: false, invalid: true, reason: error.message };
  }

  const structural = isBookStructurallyValid(book);
  if (!structural.valid) return { applied: false, invalid: true, reason: structural.reason };

  book.lastUpdateId = u;
  book.lastEventTime = Number(event.E) || null;
  book.lastTransactionTime = Number(event.T) || null;
  book.lastReceivedAt = receivedAt;
  book.appliedEvents += 1;
  book.state = 'valid';
  book.reason = null;
  return { applied: true, invalid: false, reason: null };
}

export function bookSummary(book) {
  const { bestBid, bestAsk } = bestBidAsk(book);
  const bid = bestBid ? Number(bestBid.price) : null;
  const ask = bestAsk ? Number(bestAsk.price) : null;
  return {
    symbol: book.symbol,
    state: book.state,
    reason: book.reason,
    lastUpdateId: book.lastUpdateId,
    lastEventTime: book.lastEventTime,
    lastTransactionTime: book.lastTransactionTime,
    lastReceivedAt: book.lastReceivedAt,
    snapshotAt: book.snapshotAt,
    ageMs: book.lastReceivedAt === null ? null : Math.max(0, Date.now() - book.lastReceivedAt),
    bestBid: bestBid?.price ?? null,
    bestBidQty: bestBid?.qty ?? null,
    bestAsk: bestAsk?.price ?? null,
    bestAskQty: bestAsk?.qty ?? null,
    spread: bid !== null && ask !== null ? ask - bid : null,
    appliedEvents: book.appliedEvents,
    gapCount: book.gapCount,
  };
}
