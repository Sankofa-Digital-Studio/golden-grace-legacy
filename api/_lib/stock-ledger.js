import { randomUUID } from 'node:crypto';

function createStockError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function assertNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw createStockError(
      'INVALID_MASS_BALANCE_VALUE',
      `${label} must be a non-negative integer.`
    );
  }
}

export function validatePackRunMassBalance({
  bulkInputGrams,
  packedOutputGrams,
  residualGrams,
  loggedLossGrams,
} = {}) {
  assertNonNegativeInteger(bulkInputGrams, 'bulkInputGrams');
  assertNonNegativeInteger(packedOutputGrams, 'packedOutputGrams');
  assertNonNegativeInteger(residualGrams, 'residualGrams');
  assertNonNegativeInteger(loggedLossGrams, 'loggedLossGrams');

  const totalAccountedGrams = packedOutputGrams + residualGrams + loggedLossGrams;
  const varianceGrams = bulkInputGrams - totalAccountedGrams;

  if (varianceGrams !== 0) {
    throw createStockError(
      'MASS_BALANCE_MISMATCH',
      `Pack run does not balance: input ${bulkInputGrams}g vs accounted ${totalAccountedGrams}g (variance ${varianceGrams}g).`
    );
  }

  return Object.freeze({
    balanced: true,
    bulkInputGrams,
    packedOutputGrams,
    residualGrams,
    loggedLossGrams,
    totalAccountedGrams,
    varianceGrams: 0,
  });
}

export function createStockLedger(initialItems = []) {
  const items = new Map();
  const reservations = new Map();
  const allocations = new Map();
  const movements = [];
  const movementKeys = new Set();
  const itemLocks = new Map();

  for (const item of initialItems) {
    items.set(item.id, {
      id: item.id,
      variantId: item.variantId,
      lotId: item.lotId ?? null,
      batchCode: item.batchCode,
      onHandUnits: item.onHandUnits ?? 0,
      reservedUnits: item.reservedUnits ?? 0,
      allocatedUnits: item.allocatedUnits ?? 0,
      qualityStatus: item.qualityStatus ?? 'approved',
      lotQualityStatus: item.lotQualityStatus ?? 'approved',
    });
  }

  async function withItemLock(stockItemId, work) {
    const previous = itemLocks.get(stockItemId) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    itemLocks.set(stockItemId, chained);

    await previous;
    try {
      return await work();
    } finally {
      release();
      if (itemLocks.get(stockItemId) === chained) {
        itemLocks.delete(stockItemId);
      }
    }
  }

  function recordMovement({ stockItemId, movementType, quantityDelta, sourceEventKey, referenceId }) {
    if (movementKeys.has(sourceEventKey)) {
      throw createStockError(
        'DUPLICATE_MOVEMENT_KEY',
        `Stock movement source_event_key already exists: ${sourceEventKey}`
      );
    }
    const entry = Object.freeze({
      id: randomUUID(),
      stockItemId,
      movementType,
      quantityDelta,
      sourceEventKey,
      referenceId: referenceId ?? null,
      createdAt: new Date().toISOString(),
    });
    movementKeys.add(sourceEventKey);
    movements.push(entry);
    return entry;
  }

  function getAvailableUnits(stockItemId) {
    const item = items.get(stockItemId);
    if (!item) {
      throw createStockError('STOCK_ITEM_NOT_FOUND', `Stock item not found: ${stockItemId}`);
    }
    return item.onHandUnits - item.reservedUnits - item.allocatedUnits;
  }

  async function reserveStock({
    stockItemId,
    checkoutKey,
    quantity,
    expiresAt,
    now = new Date().toISOString(),
  } = {}) {
    if (!checkoutKey || typeof checkoutKey !== 'string') {
      throw createStockError('INVALID_CHECKOUT_KEY', 'checkoutKey is required.');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createStockError('INVALID_RESERVATION_QUANTITY', 'quantity must be a positive integer.');
    }
    const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
    const expiresMs = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      throw createStockError('INVALID_RESERVATION_EXPIRY', 'expiresAt must be in the future.');
    }

    return withItemLock(stockItemId, async () => {
      const item = items.get(stockItemId);
      if (!item) {
        throw createStockError('STOCK_ITEM_NOT_FOUND', `Stock item not found: ${stockItemId}`);
      }

      // Allow callers to observe true async interleaving before checking availability.
      await Promise.resolve();

      if (item.qualityStatus !== 'approved' || item.lotQualityStatus !== 'approved') {
        throw createStockError(
          'STOCK_QUARANTINED',
          `Cannot reserve quarantined or recalled stock (${item.batchCode}).`
        );
      }

      for (const existing of reservations.values()) {
        if (
          existing.stockItemId === stockItemId &&
          existing.checkoutKey === checkoutKey &&
          existing.status === 'active'
        ) {
          return Object.freeze({ ...existing, idempotentReplay: true });
        }
      }

      const available = item.onHandUnits - item.reservedUnits - item.allocatedUnits;
      if (available < quantity) {
        throw createStockError(
          'INSUFFICIENT_AVAILABLE_STOCK',
          `Only ${available} unit(s) available for ${item.batchCode}; requested ${quantity}.`
        );
      }

      item.reservedUnits += quantity;
      const reservation = {
        id: randomUUID(),
        stockItemId,
        checkoutKey,
        quantity,
        status: 'active',
        expiresAt: new Date(expiresMs).toISOString(),
        createdAt: new Date(nowMs).toISOString(),
      };
      reservations.set(reservation.id, reservation);

      recordMovement({
        stockItemId,
        movementType: 'reserve',
        quantityDelta: -quantity,
        sourceEventKey: `reserve:${stockItemId}:${checkoutKey}`,
        referenceId: reservation.id,
      });

      return Object.freeze({ ...reservation, idempotentReplay: false });
    });
  }

  async function releaseReservation({ reservationId, reason = 'manual_release' } = {}) {
    const reservation = reservations.get(reservationId);
    if (!reservation) {
      throw createStockError('RESERVATION_NOT_FOUND', `Reservation not found: ${reservationId}`);
    }

    return withItemLock(reservation.stockItemId, async () => {
      if (reservation.status !== 'active') {
        return Object.freeze({ ...reservation, released: false });
      }
      const item = items.get(reservation.stockItemId);
      item.reservedUnits = Math.max(0, item.reservedUnits - reservation.quantity);
      reservation.status = 'released';

      recordMovement({
        stockItemId: reservation.stockItemId,
        movementType: 'release_reservation',
        quantityDelta: reservation.quantity,
        sourceEventKey: `release_reservation:${reservation.id}:${reason}`,
        referenceId: reservation.id,
      });

      return Object.freeze({ ...reservation, released: true });
    });
  }

  async function releaseExpiredReservations({ now = new Date().toISOString() } = {}) {
    const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
    const released = [];

    for (const reservation of reservations.values()) {
      if (reservation.status !== 'active') continue;
      if (Date.parse(reservation.expiresAt) > nowMs) continue;

      await withItemLock(reservation.stockItemId, async () => {
        if (reservation.status !== 'active') return;
        const item = items.get(reservation.stockItemId);
        item.reservedUnits = Math.max(0, item.reservedUnits - reservation.quantity);
        reservation.status = 'expired';

        recordMovement({
          stockItemId: reservation.stockItemId,
          movementType: 'release_reservation',
          quantityDelta: reservation.quantity,
          sourceEventKey: `release_reservation:${reservation.id}`,
          referenceId: reservation.id,
        });

        released.push(Object.freeze({ ...reservation }));
      });
    }

    return released;
  }

  async function convertReservationToAllocation({
    reservationId,
    orderLineId,
    paymentVerified = false,
  } = {}) {
    if (paymentVerified !== true) {
      throw createStockError(
        'PAYMENT_VERIFICATION_REQUIRED',
        'Cannot allocate reserved stock until payment is verified.'
      );
    }

    const reservation = reservations.get(reservationId);
    if (!reservation) {
      throw createStockError('RESERVATION_NOT_FOUND', `Reservation not found: ${reservationId}`);
    }

    return withItemLock(reservation.stockItemId, async () => {
      if (reservation.status !== 'active') {
        throw createStockError(
          'RESERVATION_NOT_ACTIVE',
          `Reservation ${reservationId} is ${reservation.status} and cannot be allocated.`
        );
      }

      const item = items.get(reservation.stockItemId);
      item.reservedUnits -= reservation.quantity;
      item.allocatedUnits += reservation.quantity;
      reservation.status = 'converted';

      const allocation = {
        id: randomUUID(),
        stockItemId: reservation.stockItemId,
        reservationId: reservation.id,
        orderLineId: orderLineId ?? null,
        quantity: reservation.quantity,
        status: 'allocated',
      };
      allocations.set(allocation.id, allocation);

      recordMovement({
        stockItemId: reservation.stockItemId,
        movementType: 'allocate',
        quantityDelta: -reservation.quantity,
        sourceEventKey: `allocate:${allocation.id}`,
        referenceId: allocation.id,
      });

      return Object.freeze({ ...allocation });
    });
  }

  async function dispatchAllocation({ allocationId, shipmentId } = {}) {
    const allocation = allocations.get(allocationId);
    if (!allocation) {
      throw createStockError('ALLOCATION_NOT_FOUND', `Allocation not found: ${allocationId}`);
    }

    return withItemLock(allocation.stockItemId, async () => {
      if (allocation.status !== 'allocated') {
        throw createStockError(
          'ALLOCATION_NOT_DISPATCHABLE',
          `Allocation ${allocationId} is already ${allocation.status}.`
        );
      }

      const item = items.get(allocation.stockItemId);
      item.allocatedUnits -= allocation.quantity;
      item.onHandUnits -= allocation.quantity;
      allocation.status = 'dispatched';

      recordMovement({
        stockItemId: allocation.stockItemId,
        movementType: 'dispatch',
        quantityDelta: -allocation.quantity,
        sourceEventKey: `dispatch:${allocation.id}:${shipmentId || 'direct'}`,
        referenceId: shipmentId ?? allocation.id,
      });

      return Object.freeze({ ...allocation });
    });
  }

  function getItemSnapshot(stockItemId) {
    const item = items.get(stockItemId);
    if (!item) {
      throw createStockError('STOCK_ITEM_NOT_FOUND', `Stock item not found: ${stockItemId}`);
    }
    return Object.freeze({
      ...item,
      availableUnits: item.onHandUnits - item.reservedUnits - item.allocatedUnits,
    });
  }

  return {
    getAvailableUnits,
    getItemSnapshot,
    getMovements: () => Object.freeze([...movements]),
    reserveStock,
    releaseReservation,
    releaseExpiredReservations,
    convertReservationToAllocation,
    dispatchAllocation,
  };
}
