import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookState, loadSnapshot, applyFuturesDepthEvent, bestBidAsk } from './book.mjs';
import { createOfiWindow, eventOfi, pushOfiWindow, topOfBookFeatures } from './ofi.mjs';

function makeBook() {
  const book = createBookState('BTCUSDT');
  loadSnapshot(book, {
    lastUpdateId: 100,
    bids: [['100', '2'], ['99', '3']],
    asks: [['101', '4'], ['102', '5']],
  }, 1000);
  book.state = 'valid';
  book.reason = null;
  return book;
}

test('event OFI sums bid and ask queue changes at the best prices', () => {
  const before = {
    bestBid: { price: '100', qty: '2' },
    bestAsk: { price: '101', qty: '4' },
  };
  const after = {
    bestBid: { price: '100', qty: '5' },
    bestAsk: { price: '101', qty: '3' },
  };
  assert.deepEqual(eventOfi(before, after), { bidFlow: 3, askFlow: 1, ofi: 4 });
});

test('event OFI handles best price improvements and deteriorations', () => {
  const before = {
    bestBid: { price: '100', qty: '2' },
    bestAsk: { price: '101', qty: '4' },
  };
  const after = {
    bestBid: { price: '100.5', qty: '1' },
    bestAsk: { price: '101.5', qty: '6' },
  };
  assert.deepEqual(eventOfi(before, after), { bidFlow: 1, askFlow: 4, ofi: 5 });
});

test('top-of-book microprice and imbalance are calculated from queue sizes', () => {
  const book = makeBook();
  const features = topOfBookFeatures(book);
  assert.equal(features.mid, 100.5);
  assert.equal(features.imbalance, -1 / 3);
  assert.equal(features.microPrice, 100 + 1 / 3);
  assert.equal(features.microPriceGap, -1 / 6);
});

test('rolling OFI window expires observations outside its time horizon', () => {
  const window = createOfiWindow(60000);
  const first = pushOfiWindow(window, 1000, 3, 10);
  assert.equal(first.ofiSum, 3);
  const second = pushOfiWindow(window, 30000, 2, 20);
  assert.equal(second.ofiSum, 5);
  assert.equal(second.averageTopDepth, 15);
  assert.equal(second.normalizedOfi, 1 / 3);
  const third = pushOfiWindow(window, 70001, -4, 8);
  assert.equal(third.ofiSum, -4);
  assert.equal(third.eventCount, 1);
});

test('replayed event feature inputs preserve the applied book update', () => {
  const book = makeBook();
  const previous = bestBidAsk(book);
  const applied = applyFuturesDepthEvent(book, {
    U: 101, u: 101, pu: 100, E: 1100, T: 1090,
    b: [['100', '5']], a: [['101', '3']],
  }, 1110);
  assert.equal(applied.applied, true);
  const current = bestBidAsk(book);
  assert.deepEqual(eventOfi(previous, current), { bidFlow: 3, askFlow: 1, ofi: 4 });
});
