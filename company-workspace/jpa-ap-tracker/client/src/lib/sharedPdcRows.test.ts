import { describe, expect, it } from 'vitest';
import type { Payable, PayableStatus } from '../api';
import { allowedPayableStatusIdsForRow } from './payableStatus';
import { hasMixedStatus, rowMembers, rowStatusTargets, sumMoney } from './sharedPdcRows';

const row = (id: number, status_id: number, amount: string, gross_amount = amount) =>
  ({ id, status_id, amount, gross_amount }) as Payable;

const status = (id: number, sort_order: number): PayableStatus => ({
  id,
  name: `S${id}`,
  sort_order,
  active: true,
  category: 'open',
  color: '#000000',
});

const statuses = [status(1, 10), status(2, 20), status(3, 30), status(5, 0)];
const targetsFor = (p: Pick<Payable, 'status_id'>) => allowedPayableStatusIdsForRow(statuses, p, null, true);
const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

describe('rowMembers', () => {
  it('stands for every sibling on a shared PDC batch', () => {
    const a = row(10, 1, '100.00');
    const b = row(11, 1, '200.00');
    expect(rowMembers({ ...a, shared_pdc_members: [a, b] }).map((m) => m.id)).toEqual([10, 11]);
  });

  it('stands for itself when it has no batch or is the only sibling the user can see', () => {
    const a = row(10, 1, '100.00');
    expect(rowMembers(a)).toEqual([a]);
    expect(rowMembers({ ...a, shared_pdc_members: [a] })).toHaveLength(1);
  });
});

describe('rowStatusTargets', () => {
  it('offers the shared next steps when every sibling has the same status', () => {
    expect(sorted(rowStatusTargets([row(10, 1, '1'), row(11, 1, '1')], targetsFor))).toEqual([2, 5]);
  });

  it('matches the single-payable choices for a row without a batch', () => {
    expect(rowStatusTargets([row(10, 2, '1')], targetsFor)).toEqual(targetsFor({ status_id: 2 }));
  });

  it('blocks the batch while sibling statuses differ, even if some next step is common', () => {
    const members = [row(10, 1, '1'), row(11, 2, '1')];
    expect(hasMixedStatus(members)).toBe(true);
    expect(rowStatusTargets(members, targetsFor)).toEqual([]);
  });

  it('blocks the batch when the user cannot move one of the siblings', () => {
    const members = [row(10, 1, '1'), row(11, 1, '1')];
    expect(rowStatusTargets(members, (p) => (p.id === 11 ? [] : targetsFor(p)))).toEqual([]);
  });
});

describe('sumMoney', () => {
  it('adds sibling amounts in cents so the parent row shows the check total', () => {
    const members = [row(10, 1, '0.10', '0.20'), row(11, 1, '0.20', '0.40'), row(12, 1, '1234.57', '1300.00')];
    expect(sumMoney(members, 'amount')).toBe(1234.87);
    expect(sumMoney(members, 'gross_amount')).toBe(1300.6);
  });
});
