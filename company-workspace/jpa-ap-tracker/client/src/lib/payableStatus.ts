import type { Payable, PayableStatus } from '../api';
import { isPdcPaymentMethodName } from './pdc';

/**
 * Allowed destinations mirror the server workflow:
 * - sort_order 0 = anytime (e.g. Reject) — always available
 * - same sort_order (> 0) = sibling choices
 * - previous / next distinct sort_order groups
 * - from sort_order 0: re-enter at the first positive sort_order group
 */
function nextStepStatusIds(statuses: PayableStatus[] | undefined, fromId: number): number[] {
  if (!statuses?.length) return [];
  const from = statuses.find((s) => s.id === fromId);
  if (!from) return [];

  const active = statuses
    .filter((s) => s.active)
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);

  const anytime = active.filter((s) => s.sort_order === 0 && s.id !== fromId).map((s) => s.id);
  const workflow = active.filter((s) => s.sort_order > 0);
  const orders = [...new Set(workflow.map((s) => s.sort_order))];
  const allowed = new Set<number>(anytime);

  const addGroup = (order: number | undefined) => {
    if (order == null) return;
    for (const s of workflow) {
      if (s.sort_order === order && s.id !== fromId) allowed.add(s.id);
    }
  };

  if (from.sort_order === 0) {
    addGroup(orders[0]);
    return [...allowed];
  }

  const idx = orders.indexOf(from.sort_order);
  addGroup(from.sort_order);
  if (idx >= 0) {
    addGroup(orders[idx - 1]);
    addGroup(orders[idx + 1]);
  }

  return [...allowed];
}

/** Allowed next statuses for a payable row (siblings / adjacent / anytime) — not a permission matrix. */
export function allowedPayableStatusIdsForRow(
  statuses: PayableStatus[] | undefined,
  payable: Pick<Payable, 'status_id'>,
  staffPermittedIds?: number[] | null,
  isAdmin?: boolean,
): number[] {
  let ids = nextStepStatusIds(statuses, payable.status_id);
  if (!isAdmin && staffPermittedIds && staffPermittedIds.length > 0) {
    ids = ids.filter((id) => staffPermittedIds.includes(id));
  }
  return ids;
}

/** Status ids that every list allows; empty when there are no lists. */
export function commonStatusIds(lists: number[][]): number[] {
  const [first = [], ...rest] = lists;
  return first.filter((id) => rest.every((ids) => ids.includes(id)));
}

/** A PDC payable entering these workflow steps must carry a balanced PDC schedule. */
export function needsPdcSchedule(paymentMethodName: string | null | undefined, next: PayableStatus): boolean {
  return isPdcPaymentMethodName(paymentMethodName) && (next.sort_order === 20 || next.sort_order === 30);
}
