import type { StatCorrectionBatchOperation } from '../../lib/actions/stat-corrections';

export function getPendingOperationsForGame(
  pendingGameId: string,
  gameId: string,
  operations: StatCorrectionBatchOperation[],
): StatCorrectionBatchOperation[] {
  return pendingGameId === gameId ? operations : [];
}

export function removePendingOperation(
  operations: StatCorrectionBatchOperation[],
  operationIndex: number,
): StatCorrectionBatchOperation[] {
  return Number.isInteger(operationIndex) && operationIndex >= 0 && operationIndex < operations.length
    ? operations.filter((_, index) => index !== operationIndex)
    : operations;
}

export function togglePendingDelete(
  operations: StatCorrectionBatchOperation[],
  eventId: string,
): StatCorrectionBatchOperation[] {
  const isAlreadyStaged = operations.some(
    (operation) => operation.operation === 'delete' && operation.eventId === eventId,
  );

  if (isAlreadyStaged) {
    return operations.filter(
      (operation) => operation.operation !== 'delete' || operation.eventId !== eventId,
    );
  }

  return [...operations, { operation: 'delete', eventId }];
}
