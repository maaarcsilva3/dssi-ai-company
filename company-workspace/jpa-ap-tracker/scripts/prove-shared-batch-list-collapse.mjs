// Proves the grouped payables list: one row per shared PDC batch, all siblings attached, shared status.
// Usage: node scripts/prove-shared-batch-list-collapse.mjs
const BASE = process.env.APP_URL ?? 'http://localhost:8080';
const USER = process.env.APP_USER ?? 'admin';
const PASS = process.env.APP_PASS ?? 'admin123';

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let failures = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `\n     ${JSON.stringify(detail)}`}`);
  if (!ok) failures += 1;
}

const list = (x) => (Array.isArray(x) ? x : x.items);
const summary = (r) => ({
  total: r.body?.total,
  rows: r.body?.items?.map((p) => ({ id: p.id, members: p.shared_pdc_members?.map((m) => [m.id, m.status_id]) })),
});

const created = [];
try {
  const login = await call('POST', '/auth/login', { username: USER, password: PASS });
  check('login', login.status === 200, login.body);
  const pdcMethod = list((await call('GET', '/payment-methods')).body).find((m) => /post dated|pdc/i.test(m.name));
  const type = list((await call('GET', '/payment-types')).body).find((t) => !/fuel/i.test(t.name));
  const client = list((await call('GET', '/clients')).body)[0];
  const statuses = list((await call('GET', '/statuses')).body);
  const open = statuses.find((s) => s.category === 'open' && s.sort_order > 0);
  const rejected = statuses.find((s) => s.category === 'cancelled' && s.sort_order === 0);
  const assignees = (await call('GET', '/users/assignees')).body ?? [];
  const userId = (assignees.find((u) => u.default_payable_status_ids?.includes(rejected?.id)) ?? assignees[0])?.id;
  check('fixtures', Boolean(userId && client && pdcMethod && type && open && rejected), { userId, open, rejected });

  const tag = `LISTGRP-${Date.now()}`;
  const line = (no, gross) => ({
    invoice_no: `${tag}-${no}`,
    gross_amount: gross,
    due_date: '2026-06-01',
    pdc_group: null,
    pdc_lines: [{ pdc_no: `${tag}-CHK`, pdc_date: '2026-12-01', amount: gross }],
  });
  const batch = await call('POST', '/payables/batch', {
    client_id: client.id,
    payment_type_id: type.id,
    payment_method_id: pdcMethod.id,
    apply_vat: false,
    apply_ewt: false,
    is_draft: false,
    status_id: open.id,
    description: tag,
    invoices: [line('A', '1000.00'), line('B', '500.00'), line('C', '250.25')],
  });
  check('batch create 201 with 3 payables', batch.status === 201 && batch.body?.count === 3, batch.body);
  const ids = (batch.body?.items ?? []).map((it) => it.id).sort((a, b) => a - b);
  created.push(...ids);

  const flat = await call('GET', `/payables?search=${tag}&category=open,cancelled`);
  check('ungrouped list unchanged: 3 rows', flat.body?.total === 3 && flat.body.items.length === 3, summary(flat));

  const grouped = await call('GET', `/payables?search=${tag}&category=open,cancelled&groupSharedPdc=true`);
  const row = grouped.body?.items?.[0];
  check(
    'grouped list: 1 row, lowest id, 3 members',
    grouped.body?.total === 1 &&
      grouped.body.items.length === 1 &&
      row.id === ids[0] &&
      row.shared_pdc_members?.map((m) => m.id).join() === ids.join(),
    summary(grouped),
  );
  check('grouped row has no helper columns', row && !('group_sort' in row) && !('group_rank' in row), Object.keys(row ?? {}));
  check('grouped totalAmount still sums every payable', grouped.body?.totalAmount === '1750.25', grouped.body?.totalAmount);

  const page = await call('GET', `/payables?search=${tag}&groupSharedPdc=true&pageSize=1&sort=amount&dir=desc`);
  check('pageSize=1 sorted by amount: batch fits one page', page.body?.total === 1 && page.body.items.length === 1, summary(page));

  const bySibling = await call('GET', `/payables?search=${tag}-B&groupSharedPdc=true`);
  check(
    'search hitting one sibling still returns the whole batch',
    bySibling.body?.items?.length === 1 && bySibling.body.items[0].shared_pdc_members?.length === 3,
    summary(bySibling),
  );

  const patch = (id) =>
    call('PATCH', `/payables/${id}/status`, {
      status_id: rejected.id,
      remarks: 'list collapse proof',
      payment_reference: null,
      paid_at: null,
      check_date: null,
      assigned_to: userId,
    });

  const diverge = await patch(ids[0]);
  check('diverge: move only the first sibling', diverge.status === 200, diverge.body);
  const mixed = await call('GET', `/payables?search=${tag}&category=open&groupSharedPdc=true`);
  const mixedRow = mixed.body?.items?.[0];
  check(
    'open filter: row is the lowest open sibling, members show both statuses',
    mixed.body?.items?.length === 1 &&
      mixedRow.id === ids[1] &&
      new Set(mixedRow.shared_pdc_members?.map((m) => m.status_id)).size === 2,
    summary(mixed),
  );

  for (const id of ids.slice(1)) {
    const r = await patch(id);
    check(`align: sibling #${id} → ${rejected.name}`, r.status === 200, r.body);
  }
  const aligned = await call('GET', `/payables?search=${tag}&category=cancelled&groupSharedPdc=true`);
  check(
    'aligned: one row, every sibling on the same status',
    aligned.body?.items?.length === 1 &&
      aligned.body.items[0].shared_pdc_members?.every((m) => m.status_id === rejected.id),
    summary(aligned),
  );
} finally {
  for (const payableId of created) await call('DELETE', `/payables/${payableId}`);
  console.log(`cleanup: deleted ${created.length} proof payable(s)`);
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
