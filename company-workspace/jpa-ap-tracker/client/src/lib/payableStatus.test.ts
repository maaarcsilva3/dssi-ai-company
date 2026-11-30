import { describe, expect, it } from 'vitest';
import type { PayableStatus } from '../api';
import { allowedPayableStatusIdsForRow, commonStatusIds, needsPdcSchedule } from './payableStatus';

const status = (id: number, name: string, sort_order: number, active = true): PayableStatus => ({
  id,
  name,
  sort_order,
  active,
  category: 'open',
  color: '#000000',
});

const statuses = [
  status(1, 'For review', 10),
  status(2, 'For approval', 20),
  status(6, 'On hold', 20),
  status(3, 'For release', 30),
  status(7, 'Retired', 30, false),
  status(4, 'Deposited', 40),
  status(5, 'Reject', 0),
];

const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

describe('allowedPayableStatusIdsForRow', () => {
  it('offers anytime, sibling, previous, and next steps', () => {
    expect(sorted(allowedPayableStatusIdsForRow(statuses, { status_id: 1 }, null, true))).toEqual([2, 5, 6]);
    expect(sorted(allowedPayableStatusIdsForRow(statuses, { status_id: 2 }, null, true))).toEqual([1, 3, 5, 6]);
  });

  it('limits staff to the statuses they may set', () => {
    expect(sorted(allowedPayableStatusIdsForRow(statuses, { status_id: 1 }, [2, 5], false))).toEqual([2, 5]);
  });
});

describe('commonStatusIds', () => {
  it('keeps only statuses every selected row can move to', () => {
    const rows = [{ status_id: 1 }, { status_id: 2 }].map((row) =>
      allowedPayableStatusIdsForRow(statuses, row, null, true),
    );
    expect(sorted(commonStatusIds(rows))).toEqual([5, 6]);
  });

  it('matches the single-row choices when one row is selected', () => {
    const one = allowedPayableStatusIdsForRow(statuses, { status_id: 3 }, null, true);
    expect(commonStatusIds([one])).toEqual(one);
  });

  it('is empty when nothing is selected or rows share no next step', () => {
    expect(commonStatusIds([])).toEqual([]);
    expect(commonStatusIds([[2, 6], [4]])).toEqual([]);
  });
});

describe('needsPdcSchedule', () => {
  it('asks PDC payables for a schedule at the approval and release steps only', () => {
    expect(needsPdcSchedule('Post Dated Check', status(2, 'For approval', 20))).toBe(true);
    expect(needsPdcSchedule('PDC', status(3, 'For release', 30))).toBe(true);
    expect(needsPdcSchedule('PDC', status(4, 'Deposited', 40))).toBe(false);
    expect(needsPdcSchedule('Cash', status(2, 'For approval', 20))).toBe(false);
  });
});
