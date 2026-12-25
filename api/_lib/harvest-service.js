import { randomUUID } from 'node:crypto';
import { validatePackRunMassBalance } from './stock-ledger.js';
import { createAuditEvent } from './audit.js';
import { createDomainError } from './http.js';

export function createHarvestService({ nowFn = () => new Date().toISOString() } = {}) {
  const apiaries = new Map();
  const lots = new Map();
  const packRuns = new Map();
  const batches = new Map();
  const packagingStock = { containers: 500, closures: 500, labels: 500 };
  const auditEvents = [];

  function resolveNow(now) {
    const val = now ?? nowFn();
    return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
  }

  function registerApiary({ registrationCode, name, town, province = 'Free State' } = {}) {
    if (!registrationCode || !name) {
      throw createDomainError('INVALID_APIARY', 'registrationCode and name are required.');
    }
    const apiary = Object.freeze({
      id: randomUUID(),
      registrationCode,
      name,
      town: town || 'Virginia',
      province,
    });
    apiaries.set(apiary.id, apiary);
    return apiary;
  }

  function receiveLot({ apiaryId, lotCode, harvestDate, netGrams, receivedBy = null, now } = {}) {
    if (!apiaries.has(apiaryId)) {
      throw createDomainError('APIARY_NOT_FOUND', `Apiary not found: ${apiaryId}.`);
    }
    if (!Number.isInteger(netGrams) || netGrams <= 0) {
      throw createDomainError('INVALID_LOT_WEIGHT', 'netGrams must be a positive integer.');
    }
    const nowIso = resolveNow(now);
    const lot = {
      id: randomUUID(),
      apiaryId,
      lotCode,
      harvestDate: harvestDate || nowIso.slice(0, 10),
      netGrams,
      remainingGrams: netGrams,
      qualityStatus: 'pending_qc',
      quarantineReason: null,
      receivedBy,
      createdAt: nowIso,
    };
    lots.set(lot.id, lot);
    return Object.freeze({ ...lot });
  }

  function approveLot({ lotId, actorUserId = null, now } = {}) {
    const lot = lots.get(lotId);
    if (!lot) throw createDomainError('LOT_NOT_FOUND', `Lot not found: ${lotId}.`);
    lot.qualityStatus = 'approved';
    auditEvents.push(
      createAuditEvent({
        actorUserId,
        action: 'lot.approved',
        entityType: 'lot',
        entityId: lot.id,
        metadata: { lotCode: lot.lotCode },
        now: resolveNow(now),
      })
    );
    return Object.freeze({ ...lot });
  }

  function setPackagingStock({ containers, closures, labels } = {}) {
    if (Number.isInteger(containers) && containers >= 0) packagingStock.containers = containers;
    if (Number.isInteger(closures) && closures >= 0) packagingStock.closures = closures;
    if (Number.isInteger(labels) && labels >= 0) packagingStock.labels = labels;
    return Object.freeze({ ...packagingStock });
  }

  function commitPackRun({
    runCode,
    inputs = [],
    outputs = [],
    residualGrams = 0,
    loggedLossGrams = 0,
    operatorUserId = null,
    now,
  } = {}) {
    const nowIso = resolveNow(now);
    if (!runCode || inputs.length === 0 || outputs.length === 0) {
      throw createDomainError('INVALID_PACK_RUN', 'runCode, inputs, and outputs are required.');
    }

    const bulkInputGrams = inputs.reduce((sum, i) => sum + i.gramsUsed, 0);
    const packedOutputGrams = outputs.reduce((sum, o) => sum + o.unitsPacked * o.unitWeightGrams, 0);
    const totalUnits = outputs.reduce((sum, o) => sum + o.unitsPacked, 0);

    // Pre-validate every lot and packaging shortage so nothing commits on partial shortage.
    for (const input of inputs) {
      const lot = lots.get(input.lotId);
      if (!lot) throw createDomainError('LOT_NOT_FOUND', `Lot not found: ${input.lotId}.`);
      if (lot.qualityStatus !== 'approved') {
        throw createDomainError('LOT_NOT_APPROVED', `Lot ${lot.lotCode} is ${lot.qualityStatus}.`);
      }
      if (lot.remainingGrams < input.gramsUsed) {
        throw createDomainError(
          'INSUFFICIENT_BULK_LOT',
          `Lot ${lot.lotCode} has ${lot.remainingGrams}g remaining; requested ${input.gramsUsed}g.`
        );
      }
    }

    if (
      packagingStock.containers < totalUnits ||
      packagingStock.closures < totalUnits ||
      packagingStock.labels < totalUnits
    ) {
      throw createDomainError(
        'INSUFFICIENT_PACKAGING',
        `Packaging shortage for ${totalUnits} unit(s).`
      );
    }

    const balance = validatePackRunMassBalance({
      bulkInputGrams,
      packedOutputGrams,
      residualGrams,
      loggedLossGrams,
    });

    // All validations passed — apply atomically.
    const consumedFromLots = packedOutputGrams + loggedLossGrams;
    let remainingToDeduct = consumedFromLots;
    for (const input of inputs) {
      const lot = lots.get(input.lotId);
      const deduction = Math.min(lot.remainingGrams, remainingToDeduct);
      lot.remainingGrams -= deduction;
      remainingToDeduct -= deduction;
      if (lot.remainingGrams === 0) lot.qualityStatus = 'exhausted';
    }

    packagingStock.containers -= totalUnits;
    packagingStock.closures -= totalUnits;
    packagingStock.labels -= totalUnits;

    const runId = randomUUID();
    const createdBatches = outputs.map((o) => {
      const batch = {
        id: randomUUID(),
        packRunId: runId,
        batchCode: o.batchCode,
        variantSku: o.variantSku,
        unitsPacked: o.unitsPacked,
        unitWeightGrams: o.unitWeightGrams,
        totalGrams: o.unitsPacked * o.unitWeightGrams,
        sourceLotIds: inputs.map((i) => i.lotId),
        qualityStatus: 'approved',
        shipments: [],
        createdAt: nowIso,
      };
      batches.set(batch.batchCode, batch);
      return batch;
    });

    const run = Object.freeze({
      id: runId,
      runCode,
      balance,
      packagingConsumed: Object.freeze({
        containers: totalUnits,
        closures: totalUnits,
        labels: totalUnits,
      }),
      operatorUserId,
      batches: Object.freeze(createdBatches.map((b) => Object.freeze({ ...b }))),
      createdAt: nowIso,
    });
    packRuns.set(run.id, run);

    auditEvents.push(
      createAuditEvent({
        actorUserId: operatorUserId,
        action: 'pack_run.committed',
        entityType: 'pack_run',
        entityId: run.id,
        metadata: { runCode, totalUnits, bulkInputGrams, packedOutputGrams, residualGrams, loggedLossGrams },
        now: nowIso,
      })
    );

    return run;
  }

  function recordBatchShipment({ batchCode, shipmentId }) {
    const batch = batches.get(batchCode);
    if (batch && !batch.shipments.includes(shipmentId)) {
      batch.shipments.push(shipmentId);
    }
  }

  function traceFromBatch(batchCode) {
    const batch = batches.get(batchCode);
    if (!batch) {
      throw createDomainError('BATCH_NOT_FOUND', `Batch not found: ${batchCode}.`);
    }
    const sourceLots = batch.sourceLotIds.map((id) => {
      const lot = lots.get(id);
      return {
        lotId: lot.id,
        lotCode: lot.lotCode,
        remainingGrams: lot.remainingGrams,
        qualityStatus: lot.qualityStatus,
      };
    });
    return Object.freeze({
      batchCode: batch.batchCode,
      variantSku: batch.variantSku,
      unitsPacked: batch.unitsPacked,
      qualityStatus: batch.qualityStatus,
      sourceLots: Object.freeze(sourceLots),
      affectedShipments: Object.freeze([...batch.shipments]),
    });
  }

  function traceOrderToLots(order) {
    const result = [];
    for (const line of order?.lines || []) {
      const batch = batches.get(line.batchCode);
      result.push({
        sku: line.sku,
        batchCode: line.batchCode,
        sourceLotCodes: batch
          ? batch.sourceLotIds.map((id) => lots.get(id)?.lotCode).filter(Boolean)
          : [],
      });
    }
    return Object.freeze(result);
  }

  function quarantineLotCascade({ lotId, reason, actorUserId = null, now } = {}) {
    const lot = lots.get(lotId);
    if (!lot) throw createDomainError('LOT_NOT_FOUND', `Lot not found: ${lotId}.`);
    const nowIso = resolveNow(now);
    lot.qualityStatus = 'quarantined';
    lot.quarantineReason = reason || 'Quality hold';

    const affectedBatches = [];
    for (const batch of batches.values()) {
      if (batch.sourceLotIds.includes(lotId)) {
        batch.qualityStatus = 'quarantined';
        affectedBatches.push(batch.batchCode);
      }
    }

    auditEvents.push(
      createAuditEvent({
        actorUserId,
        action: 'lot.quarantined',
        entityType: 'lot',
        entityId: lot.id,
        metadata: { lotCode: lot.lotCode, reason: lot.quarantineReason, affectedBatches },
        now: nowIso,
      })
    );

    return Object.freeze({
      lotId: lot.id,
      lotCode: lot.lotCode,
      qualityStatus: 'quarantined',
      affectedBatches: Object.freeze(affectedBatches),
      shippingBlocked: true,
    });
  }

  return {
    registerApiary,
    receiveLot,
    approveLot,
    setPackagingStock,
    getPackagingStock: () => Object.freeze({ ...packagingStock }),
    commitPackRun,
    recordBatchShipment,
    traceFromBatch,
    traceOrderToLots,
    quarantineLotCascade,
    getLot: (lotId) => (lots.has(lotId) ? Object.freeze({ ...lots.get(lotId) }) : null),
    getAuditEvents: () => Object.freeze([...auditEvents]),
  };
}

let defaultHarvestService = null;
export function getDefaultHarvestService() {
  if (!defaultHarvestService) {
    defaultHarvestService = createHarvestService();
  }
  return defaultHarvestService;
}
