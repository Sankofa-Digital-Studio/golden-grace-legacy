import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validatePackRunMassBalance,
  createStockLedger,
} from '../api/_lib/stock-ledger.js';

test('concurrent last-jar reservation allows exactly one buyer and never goes negative', async () => {
  const ledger = createStockLedger([
    {
      id: 'stock-1',
      variantId: 'var-500g',
      lotId: 'lot-1',
      batchCode: 'BATCH-LAST-JAR',
      onHandUnits: 1,
      qualityStatus: 'approved',
      lotQualityStatus: 'approved',
    },
  ]);

  const now = '2026-12-25T10:00:00.000Z';
  const expiresAt = '2026-12-25T10:15:00.000Z';

  const results = await Promise.allSettled([
    ledger.reserveStock({ stockItemId: 'stock-1', checkoutKey: 'checkout-buyer-a', quantity: 1, expiresAt, now }),
    ledger.reserveStock({ stockItemId: 'stock-1', checkoutKey: 'checkout-buyer-b', quantity: 1, expiresAt, now }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'INSUFFICIENT_AVAILABLE_STOCK');
  assert.equal(ledger.getAvailableUnits('stock-1'), 0);
  assert.equal(ledger.getItemSnapshot('stock-1').reservedUnits, 1);
});

test('idempotent checkoutKey replays existing hold without double reserving', async () => {
  const ledger = createStockLedger([
    { id: 'stock-2', variantId: 'var-500g', batchCode: 'BATCH-IDEMP', onHandUnits: 5 },
  ]);
  const now = '2026-12-25T10:00:00.000Z';
  const expiresAt = '2026-12-25T10:15:00.000Z';

  const first = await ledger.reserveStock({ stockItemId: 'stock-2', checkoutKey: 'checkout-same-key', quantity: 2, expiresAt, now });
  const replay = await ledger.reserveStock({ stockItemId: 'stock-2', checkoutKey: 'checkout-same-key', quantity: 2, expiresAt, now });

  assert.equal(first.id, replay.id);
  assert.equal(first.idempotentReplay, false);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(ledger.getAvailableUnits('stock-2'), 3);
});

test('quarantined stock or quarantined lot rejects reservations', async () => {
  const ledger = createStockLedger([
    { id: 'stock-q', variantId: 'var-500g', batchCode: 'BATCH-Q', onHandUnits: 10, qualityStatus: 'quarantined' },
    { id: 'stock-lot-q', variantId: 'var-500g', batchCode: 'BATCH-LOT-Q', onHandUnits: 10, qualityStatus: 'approved', lotQualityStatus: 'quarantined' },
  ]);
  const expiresAt = '2026-12-25T12:00:00.000Z';
  const now = '2026-12-25T10:00:00.000Z';

  await assert.rejects(
    () => ledger.reserveStock({ stockItemId: 'stock-q', checkoutKey: 'checkout-q-1', quantity: 1, expiresAt, now }),
    (err) => err.code === 'STOCK_QUARANTINED'
  );
  await assert.rejects(
    () => ledger.reserveStock({ stockItemId: 'stock-lot-q', checkoutKey: 'checkout-q-2', quantity: 1, expiresAt, now }),
    (err) => err.code === 'STOCK_QUARANTINED'
  );
});

test('hold expiry release restores available stock, and verified payment allocates then dispatches once', async () => {
  const ledger = createStockLedger([
    { id: 'stock-flow', variantId: 'var-500g', batchCode: 'BATCH-FLOW', onHandUnits: 4 },
  ]);

  const holdA = await ledger.reserveStock({
    stockItemId: 'stock-flow',
    checkoutKey: 'checkout-expire-a',
    quantity: 2,
    now: '2026-12-25T10:00:00.000Z',
    expiresAt: '2026-12-25T10:15:00.000Z',
  });
  assert.equal(ledger.getAvailableUnits('stock-flow'), 2);

  // Release expired hold restores availability
  const released = await ledger.releaseExpiredReservations({ now: '2026-12-25T10:20:00.000Z' });
  assert.equal(released.length, 1);
  assert.equal(released[0].id, holdA.id);
  assert.equal(ledger.getAvailableUnits('stock-flow'), 4);

  // New hold -> reject unverified payment -> allocate on verified payment -> dispatch once
  const holdB = await ledger.reserveStock({
    stockItemId: 'stock-flow',
    checkoutKey: 'checkout-paid-b',
    quantity: 3,
    now: '2026-12-25T10:25:00.000Z',
    expiresAt: '2026-12-25T10:40:00.000Z',
  });
  await assert.rejects(
    () => ledger.convertReservationToAllocation({ reservationId: holdB.id, paymentVerified: false }),
    (err) => err.code === 'PAYMENT_VERIFICATION_REQUIRED'
  );

  const alloc = await ledger.convertReservationToAllocation({
    reservationId: holdB.id,
    orderLineId: 'line-1',
    paymentVerified: true,
  });
  const afterAlloc = ledger.getItemSnapshot('stock-flow');
  assert.equal(afterAlloc.onHandUnits, 4);
  assert.equal(afterAlloc.reservedUnits, 0);
  assert.equal(afterAlloc.allocatedUnits, 3);
  assert.equal(afterAlloc.availableUnits, 1);

  await ledger.dispatchAllocation({ allocationId: alloc.id, shipmentId: 'ship-1' });
  const afterDispatch = ledger.getItemSnapshot('stock-flow');
  assert.equal(afterDispatch.onHandUnits, 1);
  assert.equal(afterDispatch.allocatedUnits, 0);
  assert.equal(afterDispatch.availableUnits, 1);

  // Double dispatch rejected
  await assert.rejects(
    () => ledger.dispatchAllocation({ allocationId: alloc.id, shipmentId: 'ship-2' }),
    (err) => err.code === 'ALLOCATION_NOT_DISPATCHABLE'
  );
  assert.equal(ledger.getMovements().length, 5);
});

test('stock ledger input validation errors', async () => {
  const ledger = createStockLedger([]);
  assert.throws(() => ledger.getAvailableUnits('missing'), (e) => e.code === 'STOCK_ITEM_NOT_FOUND');
  assert.throws(() => ledger.getItemSnapshot('missing'), (e) => e.code === 'STOCK_ITEM_NOT_FOUND');
  await assert.rejects(
    () => ledger.reserveStock({ stockItemId: 'missing', checkoutKey: '', quantity: 1, expiresAt: '2099-01-01T00:00:00Z' }),
    (e) => e.code === 'INVALID_CHECKOUT_KEY'
  );
  await assert.rejects(
    () => ledger.reserveStock({ stockItemId: 'missing', checkoutKey: 'key-1234567890', quantity: 0, expiresAt: '2099-01-01T00:00:00Z' }),
    (e) => e.code === 'INVALID_RESERVATION_QUANTITY'
  );
  await assert.rejects(
    () => ledger.reserveStock({ stockItemId: 'missing', checkoutKey: 'key-1234567890', quantity: 1, now: '2026-01-02T00:00:00Z', expiresAt: '2026-01-01T00:00:00Z' }),
    (e) => e.code === 'INVALID_RESERVATION_EXPIRY'
  );
  await assert.rejects(
    () => ledger.reserveStock({ stockItemId: 'missing', checkoutKey: 'key-1234567890', quantity: 1, now: '2026-01-01T00:00:00Z', expiresAt: '2026-01-02T00:00:00Z' }),
    (e) => e.code === 'STOCK_ITEM_NOT_FOUND'
  );
  await assert.rejects(
    () => ledger.convertReservationToAllocation({ reservationId: 'none', paymentVerified: true }),
    (e) => e.code === 'RESERVATION_NOT_FOUND'
  );
  await assert.rejects(
    () => ledger.dispatchAllocation({ allocationId: 'none' }),
    (e) => e.code === 'ALLOCATION_NOT_FOUND'
  );
});

test('50 kg harvest pack run mass balance check validates exact gram accounting', () => {
  const balanced = validatePackRunMassBalance({
    bulkInputGrams: 50000,
    packedOutputGrams: 10000,
    residualGrams: 39500,
    loggedLossGrams: 500,
  });
  assert.equal(balanced.balanced, true);
  assert.equal(balanced.varianceGrams, 0);
  assert.equal(balanced.totalAccountedGrams, 50000);

  assert.throws(
    () =>
      validatePackRunMassBalance({
        bulkInputGrams: 50000,
        packedOutputGrams: 10000,
        residualGrams: 39500,
        loggedLossGrams: 400,
      }),
    (err) => err.code === 'MASS_BALANCE_MISMATCH'
  );

  assert.throws(
    () =>
      validatePackRunMassBalance({
        bulkInputGrams: 50000,
        packedOutputGrams: -1,
        residualGrams: 50001,
        loggedLossGrams: 0,
      }),
    (err) => err.code === 'INVALID_MASS_BALANCE_VALUE'
  );
});
