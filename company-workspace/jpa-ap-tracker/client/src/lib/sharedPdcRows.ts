import type { Payable } from '../api';
import { commonStatusIds } from './payableStatus';

/** The payables one list row stands for: every sibling on its shared PDC batch, or just itself. */
export function rowMembers(row: Payable): Payable[] {
  return row.shared_pdc_members && row.shared_pdc_members.length > 1 ? row.shared_pdc_members : [row];
}

/** Siblings share one status; a batch whose siblings drifted apart must be aligned one by one. */
export function hasMixedStatus(members: Pick<Payable, 'status_id'>[]): boolean {
  return new Set(members.map((m) => m.status_id)).size > 1;
}

/** Statuses the whole row can move to together: none while siblings differ, else what every sibling allows. */
export function rowStatusTargets<T extends Pick<Payable, 'status_id'>>(
  members: T[],
  targetsFor: (p: T) => number[],
): number[] {
  return hasMixedStatus(members) ? [] : commonStatusIds(members.map(targetsFor));
}

/** Sum of a money column across members, rounded to cents. */
export function sumMoney(members: Pick<Payable, 'amount' | 'gross_amount'>[], key: 'amount' | 'gross_amount'): number {
  return members.reduce((sum, m) => sum + Math.round(Number(m[key]) * 100), 0) / 100;
}
