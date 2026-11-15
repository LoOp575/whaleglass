import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBookState,
  loadSnapshot,
  applyFuturesDepthEvent,
  bestBidAsk,
} from './book.mjs';

function snapshot() {
  return {
    lastUpdateId: 100,
    bids: [['100.00', '2'], ['99.00', '3']],
    asks: [['101.00', '4'], ['102.00', '5']],
  };
}

test('bridges snapshot and applies a valid Futures depth update', () => {
  const book = createBookState('BTCUSDT');
  loadSnapshot(book, snapshot(), 1000);
  const result = applyFuturesDepthEvent(book, {
    U: 99, u: 101, pu: 98, E: 1100, T: 1090,
    b: [['100.00', '7']], a: [['101.00', '4']],
  }, 1110);
  assert.equal(result.applied, true);
  assert.equal(book.state, 'valid');
  assert.equal(book.lastUpdateId, 101);
  assert.equal(book.bids.get('100.00'), '7');
});

test('requires pu continuity after initial synchronization', () => {
  const book = createBookState('BTCUSDT');
  loadSnapshot(book, snapshot(), 1000);
  applyFuturesDepthEvent(book, {
    U: 99, u: 101, pu: 98, E: 1100, T: 1090,
    b: [], a: [],
  }, 1110);
  const result = applyFuturesDepthEvent(book, {
    U: 102, u: 103, pu: 100, E: 1200, T: 1190,
    b: [], a: [],
  }, 1210);
  assert.equal(result.invalid, true);
  assert.equal(result.reason, 'PU_SEQUENCE_GAP');
});

test('zero quantity removes a price level', () => {
  const book = createBookState('BTCUSDT');
  loadSnapshot(book, snapshot(), 1000);
  applyFuturesDepthEvent(book, {
    U: 99, u: 101, pu: 98, E: 1100, T: 1090,
    b: [['100.00', '0']], a: [],
  }, 1110);
  assert.equal(book.bids.has('100.00'), false);
  assert.equal(bestBidAsk(book).bestBid.price, '99.00');
});

test('rejects a crossed or locked book', () => {
  const book = createBookState('BTCUSDT');
  loadSnapshot(book, snapshot(), 1000);
  const result = applyFuturesDepthEvent(book, {
    U: 99, u: 101, pu: 98, E: 1100, T: 1090,
    b: [['100.00', '0'], ['101.00', '1']], a: [['101.00', '1']],
  }, 1110);
  assert.equal(result.invalid, true);
  assert.equal(result.reason, 'CROSSED_OR_LOCKED_BOOK');
});

test('rejects a first event that starts after the snapshot boundary', () => {
  const book = createBookState('BTCUSDT');
  loadSnapshot(book, snapshot(), 1000);
  const result = applyFuturesDepthEvent(book, {
    U: 101, u: 102, pu: 100, E: 1100, T: 1090,
    b: [], a: [],
  }, 1110);
  assert.equal(result.invalid, true);
  assert.equal(result.reason, 'SNAPSHOT_EVENT_GAP');
});
