import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  errorMessage,
  qs,
  type Payable,
  type PayableList,
  type PayableStatus,
  type StatusCategory,
} from '../api';
import { useAuth } from '../auth';
import { useLedgerStatuses, useParties, usePaymentMethods, usePaymentTypes, useSettings } from '../hooks';
import { useLedger } from '../ledger';
import { ConfirmDialog, ErrorBox, Modal, StatusSelect, type ConfirmRequest } from '../components';
import { AttachmentPreview } from '../components/AttachmentPreview';
import { BulkStatusChangeModal } from '../components/BulkStatusChangeModal';
import { InvoiceLinesPanel } from '../components/InvoiceLinesPanel';
import { FuelDetailsRow, isFuelType } from '../components/FuelDetails';
import { sendStatusChange, StatusChangeModal, type StatusChangeFields } from '../components/StatusChangeModal';
import { canViewStatusHistory, StatusHistoryPanel } from '../components/StatusHistoryPanel';
import { formatDate, formatMoney } from '../format';
import { allowedPayableStatusIdsForRow, commonStatusIds } from '../lib/payableStatus';
import { hasMixedStatus, rowMembers, rowStatusTargets, sumMoney } from '../lib/sharedPdcRows';

const PAGE_SIZE = 50;
const NO_IDS: ReadonlySet<number> = new Set();

/** Status filter values: 'all', 'cat:<category>' or 'id:<statusId>'. */
function statusFilterQuery(value: string): { category?: string; statusId?: string } {
  if (value.startsWith('cat:')) return { category: value.slice(4) };
  if (value.startsWith('id:')) return { statusId: value.slice(3) };
  return {};
}

/** Drafts: creator (or assignee). Submitted: assignee only. Admins: all. */
function canEditLedgerDoc(
  isAdmin: boolean,
  userId: number | undefined,
  p: Pick<Payable, 'is_draft' | 'created_by' | 'assigned_to'>,
) {
  if (isAdmin) return true;
  if (userId == null) return false;
  if (p.is_draft) return p.created_by === userId || p.assigned_to === userId;
  return p.assigned_to === userId;
}

export default function PayablesPage() {
  const ledger = useLedger();
  const auth = useAuth();
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const [preview, setPreview] = useState<Payable | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Bulk selection belongs to one list view (filters, sort, page); another view starts with nothing selected. */
  const view = sp.toString();
  const [selection, setSelection] = useState<{ view: string; ids: ReadonlySet<number> }>({ view, ids: NO_IDS });
  const selectedIds = selection.view === view ? selection.ids : NO_IDS;
  const setSelected = (ids: number[], on: boolean) =>
    setSelection((s) => {
      const next = new Set(s.view === view ? s.ids : NO_IDS);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return { view, ids: next };
    });
  const [bulkStatus, setBulkStatus] = useState<PayableStatus | null>(null);
  /** Status change on a shared PDC batch row: applies to every sibling still in `members`. */
  const [batchChange, setBatchChange] = useState<{ members: Payable[]; next: PayableStatus } | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [fuelOpenId, setFuelOpenId] = useState<number | null>(null);

  const [statusChange, setStatusChange] = useState<{ payable: Payable; next: PayableStatus } | null>(null);
  const [historyPayable, setHistoryPayable] = useState<Payable | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [showMoreFilters, setShowMoreFilters] = useState(
    () =>
      Boolean(
        sp.get('dueFrom') ||
          sp.get('dueTo') ||
          sp.get('reference') ||
          sp.get('includeDrafts') === 'true' ||
          sp.get('draftsOnly') === 'true',
      ),
  );

  const filters = {
    status: sp.get('status') ?? 'cat:open',
    clientId: sp.get('clientId') ?? '',
    typeId: sp.get('typeId') ?? '',
    methodId: sp.get('methodId') ?? '',
    dueFrom: sp.get('dueFrom') ?? '',
    dueTo: sp.get('dueTo') ?? '',
    search: sp.get('search') ?? '',
    reference: sp.get('reference') ?? '',
    includeDrafts: sp.get('includeDrafts') === 'true',
    draftsOnly: sp.get('draftsOnly') === 'true',
    sort: sp.get('sort') ?? 'due_date',
    dir: sp.get('dir') ?? 'asc',
    page: Number(sp.get('page') ?? 1),
  };

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setSp(next, { replace: true });
  };

  const toggleSort = (col: string) => {
    const next = new URLSearchParams(sp);
    next.set('dir', filters.sort === col && filters.dir === 'asc' ? 'desc' : 'asc');
    next.set('sort', col);
    setSp(next, { replace: true });
  };

  const setDraftFilters = (includeDrafts: boolean, draftsOnly: boolean) => {
    const next = new URLSearchParams(sp);
    if (includeDrafts) next.set('includeDrafts', 'true');
    else next.delete('includeDrafts');
    if (draftsOnly) next.set('draftsOnly', 'true');
    else next.delete('draftsOnly');
    next.delete('page');
    setSp(next, { replace: true });
  };

  const clients = useParties(ledger.partyEndpoint, true);
  const types = usePaymentTypes(true);
  const methods = usePaymentMethods(true);
  const statuses = useLedgerStatuses(ledger.statusEndpoint);
  const settings = useSettings();
  const today = settings.data?.today ?? '';

  const list = useQuery({
    queryKey: ['ledger', ledger.kind, 'list', filters],
    queryFn: () => {
      const { status, ...rest } = filters;
      return api.get<PayableList>(
        `${ledger.apiBase}${qs({
          ...rest,
          ...statusFilterQuery(status),
          pageSize: PAGE_SIZE,
          groupSharedPdc: ledger.kind === 'payable',
        })}`,
      );
    },
    placeholderData: keepPreviousData,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['ledger', ledger.kind] });
    qc.invalidateQueries({ queryKey: ['upcoming', ledger.kind] });
  };

  const remove = useMutation({
    mutationFn: (id: number) => api.del(`${ledger.apiBase}/${id}`),
    onSuccess: () => {
      setConfirm(null);
      invalidate();
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  const invalidateAfterStatusChange = () => {
    invalidate();
    qc.invalidateQueries({ queryKey: ['payable-status-history'] });
    qc.invalidateQueries({ queryKey: ['source-accounts'] });
    qc.invalidateQueries({ queryKey: ['source-transactions'] });
  };

  const changeStatus = useMutation({
    mutationFn: ({ id, statusId, fields }: { id: number; statusId: number; fields: StatusChangeFields }) =>
      sendStatusChange(ledger.apiBase, id, statusId, fields),
    onSuccess: () => {
      setStatusChange(null);
      invalidateAfterStatusChange();
    },
    onError: (e) => setActionError(errorMessage(e)),
  });

  const onStatusChange = (p: Payable, next: PayableStatus) => {
    setActionError(null);
    if (next.id === p.status_id) return;
    setStatusChange({ payable: p, next });
  };

  const onBatchStatusChange = (members: Payable[], next: PayableStatus) => {
    setActionError(null);
    setNotice(null);
    if (next.id === members[0]!.status_id) return;
    setBatchChange({ members, next });
  };

  const onDelete = (p: Payable) => {
    setActionError(null);
    setConfirm({
      title: `Delete ${ledger.doc}`,
      message: `Delete ${ledger.doc} #${p.id} for ${p.client_name} (${formatMoney(p.amount)})? This cannot be undone.`,
      onConfirm: () => remove.mutate(p.id),
    });
  };

  const data = list.data;
  /** Statuses this user may move `p` to from the list; empty when the row's status is not theirs to change. */
  const statusTargetsFor = (p: Payable): number[] =>
    ledger.kind === 'payable' && auth.can(ledger.perms.status) && (auth.isAdmin || p.assigned_to === auth.user?.id)
      ? allowedPayableStatusIdsForRow(statuses.data, p, auth.user?.payable_status_ids, auth.isAdmin)
      : [];
  /** A row moves as one unit: a shared PDC batch row needs a status every sibling allows. */
  const rowTargetsFor = (row: Payable) => rowStatusTargets(rowMembers(row), statusTargetsFor);
  const showSelect = ledger.kind === 'payable' && auth.can(ledger.perms.status);
  const selectableRows = (data?.items ?? []).filter((row) => rowTargetsFor(row).length > 0);
  const isRowSelected = (row: Payable) => rowMembers(row).every((m) => selectedIds.has(m.id));
  const selectedPayables = selectableRows.filter(isRowSelected).flatMap(rowMembers);
  const selectedTotal = sumMoney(selectedPayables, 'amount');
  const bulkAllowedIds = commonStatusIds(selectedPayables.map(statusTargetsFor));
  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const sortMark = (col: string) => (filters.sort === col ? (filters.dir === 'asc' ? ' ▲' : ' ▼') : '');
  const customFieldColumns =
    ledger.kind === 'payable'
      ? (statuses.data ?? []).flatMap((s) =>
          s.active
            ? (s.custom_fields ?? [])
                .filter((f) => f.show_in_list && f.label.trim())
                .map((f) => ({ ...f, statusName: s.name }))
            : [],
        )
      : [];
  const baseColSpan = (auth.isAdmin ? 12 : 11) + customFieldColumns.length + (showSelect ? 1 : 0);

  /** Status dropdown for payables that share one status, or plain text when this user cannot move all of them. */
  const statusControl = (members: Payable[], targets: number[], onChange: (next: PayableStatus) => void) => {
    const p = members[0]!;
    if (!auth.can(ledger.perms.status)) return <span style={{ color: p.status_color }}>{p.status_name}</span>;
    if (targets.length > 0) {
      return (
        <StatusSelect
          statuses={statuses.data}
          value={p.status_id}
          allowedIds={targets}
          disabled={changeStatus.isPending}
          onChange={onChange}
        />
      );
    }
    const canChange = members.every((m) => auth.isAdmin || m.assigned_to === auth.user?.id);
    return (
      <span style={{ color: p.status_color }} title={canChange ? 'You are not allowed to set this status' : undefined}>
        {p.status_name}
      </span>
    );
  };

  const filesCell = (p: Payable) =>
    p.attachment_count > 0 ? (
      <button type="button" className="btn ghost small" onClick={() => setPreview(p)}>
        View {p.attachment_count} file{p.attachment_count === 1 ? '' : 's'}
      </button>
    ) : (
      <span className="muted">-</span>
    );

  const actionsCell = (p: Payable) => (
    <>
      {canEditLedgerDoc(auth.isAdmin, auth.user?.id, p) && auth.can(ledger.perms.edit) ? (
        <Link className="btn small" to={`${ledger.listPath}/${p.id}`}>
          Edit
        </Link>
      ) : (
        auth.can(ledger.perms.view) && (
          <Link className="btn small" to={`${ledger.listPath}/${p.id}`}>
            View
          </Link>
        )
      )}
      {canViewStatusHistory(auth, ledger.kind) && (
        <button type="button" className="btn small" onClick={() => setHistoryPayable(p)}>
          History
        </button>
      )}
      {canEditLedgerDoc(auth.isAdmin, auth.user?.id, p) && auth.can(ledger.perms.delete) && (
        <button className="btn small danger" onClick={() => onDelete(p)}>
          Delete
        </button>
      )}
    </>
  );

  return (
    <section>
      <div className="page-header">
        <h1>{ledger.title}</h1>
        {auth.can(ledger.perms.create) && (
          <div className="page-header-actions">
            <Link to={`${ledger.listPath}/new`} className="btn primary">
              {ledger.newLabel}
            </Link>
          </div>
        )}
      </div>

      <div className="filters card">
        <label className="filter-compact">
          Status
          <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="all">All</option>
            <optgroup label="By category">
              {(Object.keys(ledger.categoryLabels) as StatusCategory[]).map((c) => (
                <option key={c} value={`cat:${c}`}>
                  {ledger.categoryLabels[c]}
                </option>
              ))}
            </optgroup>
            <optgroup label="By status">
              {statuses.data?.map((s) => (
                <option key={s.id} value={`id:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="filter-party">
          {ledger.party}
          <select value={filters.clientId} onChange={(e) => setFilter('clientId', e.target.value)}>
            <option value="">All</option>
            {clients.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-compact">
          Type
          <select value={filters.typeId} onChange={(e) => setFilter('typeId', e.target.value)}>
            <option value="">All</option>
            {types.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-compact">
          Method
          <select value={filters.methodId} onChange={(e) => setFilter('methodId', e.target.value)}>
            <option value="">All</option>
            {methods.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Search
          <input
            type="search"
            placeholder={ledger.searchPlaceholder}
            defaultValue={filters.search}
            onKeyDown={(e) => e.key === 'Enter' && setFilter('search', (e.target as HTMLInputElement).value)}
            onBlur={(e) => e.target.value !== filters.search && setFilter('search', e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setShowMoreFilters((v) => !v)}
        >
          {showMoreFilters ? 'Fewer filters' : 'More filters'}
        </button>
        {showMoreFilters && (
          <>
            <label className="filter-date">
              Due from
              <input type="date" value={filters.dueFrom} onChange={(e) => setFilter('dueFrom', e.target.value)} />
            </label>
            <label className="filter-date">
              Due to
              <input type="date" value={filters.dueTo} onChange={(e) => setFilter('dueTo', e.target.value)} />
            </label>
            <label className="filter-compact">
              Reference no.
              <input
                type="search"
                inputMode="numeric"
                placeholder="Payment reference"
                defaultValue={filters.reference}
                onKeyDown={(e) => e.key === 'Enter' && setFilter('reference', (e.target as HTMLInputElement).value)}
                onBlur={(e) => e.target.value !== filters.reference && setFilter('reference', e.target.value)}
              />
            </label>
            {ledger.kind === 'payable' && (
              <>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={filters.includeDrafts || filters.draftsOnly}
                    onChange={(e) => setDraftFilters(e.target.checked, false)}
                  />
                  Include drafts
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={filters.draftsOnly}
                    onChange={(e) => setDraftFilters(e.target.checked || filters.includeDrafts, e.target.checked)}
                  />
                  Drafts only
                </label>
              </>
            )}
          </>
        )}
      </div>

      <ErrorBox error={list.error ? errorMessage(list.error) : actionError} />
      {notice && <div className="alert success">{notice}</div>}

      <div className="summary">
        <span>
          <strong>{data?.total ?? 0}</strong> {ledger.docs}
        </span>
        <span>
          Total: <strong>{formatMoney(data?.totalAmount ?? 0)}</strong>
        </span>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              {showSelect && (
                <th>
                  <input
                    type="checkbox"
                    aria-label={`Select all ${ledger.docs} on this page`}
                    disabled={selectableRows.length === 0}
                    checked={selectableRows.length > 0 && selectableRows.every(isRowSelected)}
                    onChange={(e) =>
                      setSelected(
                        selectableRows.flatMap(rowMembers).map((p) => p.id),
                        e.target.checked,
                      )
                    }
                  />
                </th>
              )}
              <th className="sortable" onClick={() => toggleSort('client')}>
                {ledger.party}{sortMark('client')}
              </th>
              <th>Invoice</th>
              <th className="sortable" onClick={() => toggleSort('due_date')}>
                Due{sortMark('due_date')}
              </th>
              <th className="num sortable" onClick={() => toggleSort('amount')}>
                Amount{sortMark('amount')}
              </th>
              <th>Status</th>
              {customFieldColumns.map((f) => (
                <th key={`cf-${f.id}`} title={f.statusName}>
                  {f.label}
                </th>
              ))}
              <th>Method</th>
              <th className="sortable" onClick={() => toggleSort('payment_reference')}>
                Reference{sortMark('payment_reference')}
              </th>
              <th>Source</th>
              {auth.isAdmin && <th>Assigned</th>}
              <th>Type</th>
              <th>Files</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={baseColSpan}>Loading...</td>
              </tr>
            )}
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={baseColSpan} className="muted">
                  {ledger.emptyList}
                </td>
              </tr>
            )}
            {data?.items.map((p) => {
              const members = rowMembers(p);
              const batch = members.length > 1;
              const mixed = hasMixedStatus(members);
              const invoiceCount = batch ? members.length : p.invoice_count ?? 0;
              const multi = invoiceCount > 1;
              const dueDate = batch ? members.map((m) => m.due_date).sort()[0]! : p.due_date;
              const overdue = p.status_category === 'open' && today && dueDate < today;
              const amount = batch ? sumMoney(members, 'amount') : Number(p.amount);
              const gross = batch ? sumMoney(members, 'gross_amount') : Number(p.gross_amount);
              const taxed = members.some((m) => m.apply_vat || m.apply_ewt);
              const attachmentCount = members.reduce((sum, m) => sum + m.attachment_count, 0);
              const expanded = expandedId === p.id;
              const fuelOpen = fuelOpenId === p.id;
              const colSpan = baseColSpan;
              const statusTargets = rowTargetsFor(p);
              const toggleExpand = () => {
                if (!multi) return;
                setExpandedId((id) => (id === p.id ? null : p.id));
              };
              return (
                <Fragment key={p.id}>
                  <tr
                    className={`${overdue ? 'overdue' : ''} ${multi ? 'expandable' : ''} ${expanded ? 'expanded' : ''}`}
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('a, button, input, select, textarea, label')) toggleExpand();
                    }}
                  >
                    {showSelect && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={
                            batch
                              ? `Select shared PDC batch of ${members.length} ${ledger.docs}`
                              : `Select ${ledger.doc} #${p.id}`
                          }
                          disabled={statusTargets.length === 0}
                          title={
                            mixed
                              ? 'These payables have different statuses. Align them first.'
                              : statusTargets.length === 0
                                ? 'You cannot change this status'
                                : undefined
                          }
                          checked={isRowSelected(p) && statusTargets.length > 0}
                          onChange={(e) => setSelected(members.map((m) => m.id), e.target.checked)}
                        />
                      </td>
                    )}
                    <td>
                      <Link to={`${ledger.listPath}/${p.id}`}>{p.client_name}</Link>
                      {p.is_draft && <div><span className="badge-draft">Draft</span></div>}
                      {p.description && <div className="muted small">{p.description}</div>}
                    </td>
                    <td>
                      {multi ? (
                        <button type="button" className="accordion-toggle" onClick={toggleExpand} aria-expanded={expanded}>
                          <span className={`chevron ${expanded ? 'open' : ''}`} aria-hidden>
                            ▶
                          </span>
                          <span>
                            {invoiceCount} invoices
                            {batch ? (
                              <span className="muted"> · {members.map((m) => m.invoice_no ?? `#${m.id}`).join(', ')}</span>
                            ) : (
                              p.invoice_no && <span className="muted"> · {p.invoice_no}</span>
                            )}
                          </span>
                        </button>
                      ) : (
                        <>
                          {p.invoice_no ?? <span className="muted">-</span>}
                          {p.invoice_date && <div className="muted small">{formatDate(p.invoice_date)}</div>}
                        </>
                      )}
                      {batch && <div className="muted small">One PDC for all</div>}
                    </td>
                    <td>
                      {formatDate(dueDate)}
                      {overdue && <div className="tag-overdue">overdue</div>}
                    </td>
                    <td className="num">
                      {formatMoney(amount)}
                      {taxed || gross !== amount ? <div className="muted small">gross {formatMoney(gross)}</div> : null}
                    </td>
                    <td>
                      {mixed ? (
                        <>
                          <span className="tag-overdue">Mixed statuses</span>
                          <div className="muted small">
                            {[...new Set(members.map((m) => m.status_name))].join(', ')}. Align each invoice below.
                          </div>
                        </>
                      ) : (
                        statusControl(members, statusTargets, (next) =>
                          batch ? onBatchStatusChange(members, next) : onStatusChange(p, next),
                        )
                      )}
                      {multi && !mixed && <div className="muted small">For all {invoiceCount} invoices</div>}
                      {!mixed && p.status_category === 'paid' && p.paid_at && (
                        <div className="muted small">{formatDate(p.paid_at)}</div>
                      )}
                    </td>
                    {customFieldColumns.map((f) => (
                      <td key={`cfv-${p.id}-${f.id}`}>
                        {p.status_field_values?.[String(f.id)] ?? <span className="muted">-</span>}
                      </td>
                    ))}
                    <td>
                      {p.payment_method_name}
                      {p.payment_term_name && <div className="muted small">{p.payment_term_name}</div>}
                    </td>
                    <td>
                      {p.payment_reference ?? <span className="muted">-</span>}
                      {(p.pdc_count ?? 0) > 1 && (
                        <div className="muted small">{p.pdc_count} PDCs</div>
                      )}
                    </td>
                    <td>
                      {p.source_account_bank_name ? (
                        <>
                          {p.source_account_bank_name}
                          {p.source_account_number && <div className="muted small">{p.source_account_number}</div>}
                        </>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    {auth.isAdmin && <td>{p.assigned_to_name ?? <span className="muted">-</span>}</td>}
                    <td>
                      {ledger.fuel && isFuelType(p.payment_type_name) ? (
                        <button
                          type="button"
                          className="accordion-toggle"
                          onClick={() => setFuelOpenId((id) => (id === p.id ? null : p.id))}
                          aria-expanded={fuelOpen}
                        >
                          <span className={`chevron ${fuelOpen ? 'open' : ''}`} aria-hidden>
                            ▶
                          </span>
                          <span>{p.payment_type_name}</span>
                        </button>
                      ) : (
                        p.payment_type_name
                      )}
                    </td>
                    <td>
                      {batch ? (
                        attachmentCount > 0 ? (
                          <span className="muted small">
                            {attachmentCount} file{attachmentCount === 1 ? '' : 's'}
                          </span>
                        ) : (
                          <span className="muted">-</span>
                        )
                      ) : (
                        filesCell(p)
                      )}
                    </td>
                    <td className="actions">
                      {batch ? <span className="muted small">Per invoice</span> : actionsCell(p)}
                    </td>
                  </tr>
                  {ledger.fuel && fuelOpen && <FuelDetailsRow payable={p} colSpan={colSpan} />}
                  {expanded && batch && (
                    <tr className="invoice-accordion-row">
                      <td colSpan={colSpan}>
                        <table className="invoice-lines-table shared-batch-table">
                          <thead>
                            <tr>
                              <th>Payable</th>
                              <th>Invoice no.</th>
                              <th>Invoice date</th>
                              <th>Due date</th>
                              <th className="num">Amount</th>
                              <th>Status</th>
                              <th>Reference</th>
                              <th>Files</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {members.map((m) => (
                              <tr key={m.id}>
                                <td>
                                  <Link to={`${ledger.listPath}/${m.id}`}>#{m.id}</Link>
                                </td>
                                <td>{m.invoice_no ?? <span className="muted">-</span>}</td>
                                <td>{m.invoice_date ? formatDate(m.invoice_date) : <span className="muted">-</span>}</td>
                                <td>{formatDate(m.due_date)}</td>
                                <td className="num">{formatMoney(m.amount)}</td>
                                <td>
                                  {mixed ? (
                                    statusControl([m], statusTargetsFor(m), (next) => onStatusChange(m, next))
                                  ) : (
                                    <span style={{ color: m.status_color }}>{m.status_name}</span>
                                  )}
                                </td>
                                <td>{m.payment_reference ?? <span className="muted">-</span>}</td>
                                <td>{filesCell(m)}</td>
                                <td className="actions">{actionsCell(m)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                  {expanded && !batch && <InvoiceLinesPanel payableId={p.id} colSpan={colSpan} />}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="pager">
          <button className="btn small" disabled={filters.page <= 1} onClick={() => setFilter('page', String(filters.page - 1))}>
            Prev
          </button>
          <span>
            Page {filters.page} of {totalPages}
          </span>
          <button
            className="btn small"
            disabled={filters.page >= totalPages}
            onClick={() => setFilter('page', String(filters.page + 1))}
          >
            Next
          </button>
        </div>
      )}

      {selectedPayables.length > 0 && (
        <div className="release-bar">
          <span className="release-bar-summary">
            <strong>{selectedPayables.length}</strong> selected · <strong>{formatMoney(selectedTotal)}</strong>
          </span>
          <div className="release-bar-controls">
            <label className="row">
              Set status to
              <StatusSelect
                statuses={statuses.data}
                value=""
                allowedIds={bulkAllowedIds}
                disabled={bulkAllowedIds.length === 0}
                placeholder={bulkAllowedIds.length ? 'Choose status...' : 'No status fits every selected row'}
                onChange={(next) => {
                  setActionError(null);
                  setNotice(null);
                  setBulkStatus(next);
                }}
              />
            </label>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setSelected(selectedPayables.map((p) => p.id), false)}
            >
              Clear selection
            </button>
          </div>
        </div>
      )}

      {bulkStatus && selectedPayables.length > 0 && (
        <BulkStatusChangeModal
          payables={selectedPayables}
          nextStatus={bulkStatus}
          onApplied={(updatedIds) => {
            setSelected(updatedIds, false);
            if (updatedIds.length === 0) return;
            invalidateAfterStatusChange();
            setNotice(`${updatedIds.length} ${ledger.docs} set to ${bulkStatus.name}.`);
            if (updatedIds.length === selectedPayables.length) setBulkStatus(null);
          }}
          onClose={() => setBulkStatus(null)}
        />
      )}

      {batchChange && (
        <BulkStatusChangeModal
          payables={batchChange.members}
          nextStatus={batchChange.next}
          onApplied={(updatedIds) => {
            if (updatedIds.length === 0) return;
            invalidateAfterStatusChange();
            const left = batchChange.members.filter((m) => !updatedIds.includes(m.id));
            setNotice(
              `${updatedIds.length} of ${updatedIds.length + left.length} ${ledger.docs} in the shared PDC batch set to ${batchChange.next.name}.`,
            );
            setBatchChange(left.length > 0 ? { ...batchChange, members: left } : null);
          }}
          onClose={() => setBatchChange(null)}
        />
      )}

      <ConfirmDialog
        request={confirm}
        pending={remove.isPending}
        onClose={() => setConfirm(null)}
      />

      {preview && <AttachmentPreview payable={preview} onClose={() => setPreview(null)} />}

      {statusChange && (
        <StatusChangeModal
          payable={statusChange.payable}
          nextStatus={statusChange.next}
          pending={changeStatus.isPending}
          submitError={actionError}
          onClose={() => {
            setStatusChange(null);
            setActionError(null);
          }}
          onConfirm={(fields) => {
            setActionError(null);
            changeStatus.mutate({ id: statusChange.payable.id, statusId: statusChange.next.id, fields });
          }}
        />
      )}

      {historyPayable && (
        <Modal
          title={`Status history · #${historyPayable.id}${
            historyPayable.invoice_no ? ` · ${historyPayable.invoice_no}` : ''
          }`}
          onClose={() => setHistoryPayable(null)}
        >
          <p className="muted">
            {historyPayable.client_name} · {formatMoney(historyPayable.amount)}
          </p>
          <StatusHistoryPanel documentId={historyPayable.id} defaultOpen />
        </Modal>
      )}
    </section>
  );
}

