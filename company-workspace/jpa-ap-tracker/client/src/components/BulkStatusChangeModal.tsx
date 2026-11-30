import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, errorMessage, type Payable, type PayableStatus } from '../api';
import { ErrorBox, Modal } from '../components';
import { formatMoney } from '../format';
import { useAssignees, useSourceAccounts } from '../hooks';
import { useLedger } from '../ledger';
import { needsPdcSchedule } from '../lib/payableStatus';
import { pdcLinesFromApi, pdcScheduleProblem } from '../lib/pdc';
import { sendStatusChange, statusRequirements, type StatusChangeFields } from './StatusChangeModal';

interface Failure {
  payable: Payable;
  error: string;
}

const rowLabel = (p: Payable) => `#${p.id} ${p.client_name}${p.invoice_no ? ` · ${p.invoice_no}` : ''}`;

/**
 * Moves every selected payable to one status. Asks once for what the single-row modal asks per payable,
 * checks all rows before writing, then sends the same PATCH the single-row modal sends, one payable at a time.
 */
export function BulkStatusChangeModal({
  payables,
  nextStatus,
  onApplied,
  onClose,
}: {
  payables: Payable[];
  nextStatus: PayableStatus;
  /** Called with the payables that moved; the rest stay selected for a retry. */
  onApplied: (updatedIds: number[]) => void;
  onClose: () => void;
}) {
  const ledger = useLedger();
  const { needsRemarks, isPaid, needsSource, requireFile, customFields, isAnytime } = statusRequirements(
    nextStatus,
    ledger,
  );
  const [remarks, setRemarks] = useState('');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [checkDate, setCheckDate] = useState('');
  const [sourceAccountId, setSourceAccountId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [uploadedTo, setUploadedTo] = useState<ReadonlySet<number>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<Failure[]>([]);

  const accounts = useSourceAccounts(false, needsSource);
  const assignees = useAssignees();
  const anytimeAssigneeChoices = useMemo(() => {
    const all = assignees.data ?? [];
    const bound = all.filter((u) => u.default_payable_status_ids?.includes(nextStatus.id));
    return bound.length > 0 ? bound : all;
  }, [assignees.data, nextStatus.id]);
  const defaultAssignee = assignees.data?.find((u) => u.default_payable_status_ids?.includes(nextStatus.id));

  useEffect(() => {
    if (isAnytime && !assignedTo && anytimeAssigneeChoices.length === 1) {
      setAssignedTo(String(anytimeAssigneeChoices[0]!.id));
    }
  }, [isAnytime, assignedTo, anytimeAssigneeChoices]);

  useEffect(() => {
    if (needsSource && !sourceAccountId && accounts.data?.length === 1) setSourceAccountId(String(accounts.data[0]!.id));
  }, [needsSource, sourceAccountId, accounts.data]);

  const total = payables.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0) / 100;
  const running = progress != null;

  /** Every reason a row would be refused, found before any write so a bad batch changes nothing. */
  const problems = async (): Promise<string[]> => {
    if (needsRemarks && !remarks.trim()) return ['Remarks are required when cancelling.'];
    if (isPaid && !checkDate) return ['Check date is required when marking as paid.'];
    if (needsSource && !sourceAccountId) return [ledger.reserveMissing];
    if (isAnytime && !assignedTo) return [`Choose who to assign when moving to “${nextStatus.name}”.`];
    const blankField = customFields.find((field) => !customFieldValues[String(field.id)]?.trim());
    if (blankField) return [`${blankField.label} is required.`];

    const found: string[] = [];
    if (isPaid && !reference.trim()) {
      for (const p of payables) {
        if (p.requires_reference && !p.payment_reference) {
          found.push(`${rowLabel(p)}: ${p.payment_method_name} needs a check no. / transaction ref.`);
        }
      }
    }
    if (requireFile && files.length === 0) {
      for (const p of payables) {
        if (p.attachment_count < 1 && !uploadedTo.has(p.id)) found.push(`${rowLabel(p)}: upload at least one file.`);
      }
    }
    const pdcRows = payables.filter((p) => needsPdcSchedule(p.payment_method_name, nextStatus));
    const details = await Promise.all(pdcRows.map((p) => api.get<Payable>(`${ledger.apiBase}/${p.id}`)));
    for (const detail of details) {
      (detail.invoices ?? []).forEach((inv, i) => {
        if (inv.pdc_group) return;
        const problem = pdcScheduleProblem(pdcLinesFromApi(inv.pdc_lines), Number(inv.net_amount));
        if (problem) found.push(`${rowLabel(detail)} invoice ${i + 1}: ${problem}. Fix it on the payable first.`);
      });
    }
    return found;
  };

  const fieldsFor = (p: Payable): StatusChangeFields => ({
    remarks: remarks.trim(),
    payment_reference: reference.trim() || p.payment_reference || null,
    paid_at: isPaid ? paidAt || null : null,
    check_date: isPaid ? checkDate : null,
    source_account_id: needsSource ? Number(sourceAccountId) : p.source_account_id ?? undefined,
    assigned_to: isAnytime ? Number(assignedTo) : undefined,
    custom_field_values: Object.fromEntries(
      customFields.map((field) => [String(field.id), customFieldValues[String(field.id)]!.trim()]),
    ),
  });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFailures([]);
    setProgress({ done: 0, total: payables.length });
    try {
      const found = await problems();
      if (found.length) {
        setError(`Nothing was changed.\n${found.join('\n')}`);
        return;
      }
      const updated: number[] = [];
      const failed: Failure[] = [];
      const uploaded = new Set(uploadedTo);
      for (const [i, p] of payables.entries()) {
        setProgress({ done: i, total: payables.length });
        try {
          if (requireFile && files.length > 0 && !uploaded.has(p.id)) {
            const fd = new FormData();
            for (const f of files) fd.append('files', f);
            await api.post(`${ledger.apiBase}/${p.id}/attachments`, fd);
            uploaded.add(p.id);
          }
          await sendStatusChange(ledger.apiBase, p.id, nextStatus.id, fieldsFor(p));
          updated.push(p.id);
        } catch (err) {
          failed.push({ payable: p, error: errorMessage(err) });
        }
      }
      setUploadedTo(uploaded);
      setFailures(failed);
      onApplied(updated);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setProgress(null);
    }
  };

  return (
    <Modal
      title={`Change ${payables.length} ${ledger.docs} → ${nextStatus.name}`}
      onClose={running ? () => undefined : onClose}
    >
      <form className="status-change-form" onSubmit={onSubmit}>
        <p className="muted">
          {payables.length} selected · {formatMoney(total)}
        </p>
        <ul className="muted small" style={{ maxHeight: '8rem', overflowY: 'auto', margin: 0, paddingLeft: '1.25rem' }}>
          {payables.map((p) => (
            <li key={p.id}>
              {rowLabel(p)} · {formatMoney(p.amount)}
              {(p.invoice_count ?? 0) > 1 ? ` · ${p.invoice_count} invoices` : ''}
            </li>
          ))}
        </ul>

        <label>
          Remarks {needsRemarks ? '*' : '(optional)'}
          <textarea
            rows={3}
            value={remarks}
            required={needsRemarks}
            placeholder={needsRemarks ? 'Reason for cancellation' : 'Optional note, saved on every selected payable'}
            onChange={(e) => setRemarks(e.target.value)}
          />
        </label>

        {customFields.map((field) => (
          <label key={field.id}>
            {field.label} *
            <input
              type={field.field_type === 'date' ? 'date' : 'text'}
              value={customFieldValues[String(field.id)] ?? ''}
              required
              onChange={(e) => setCustomFieldValues((prev) => ({ ...prev, [String(field.id)]: e.target.value }))}
            />
          </label>
        ))}

        {requireFile && (
          <label>
            File upload {payables.every((p) => p.attachment_count > 0) ? '(optional)' : '*'}
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            <span className="hint">Files you pick here are attached to every selected payable.</span>
          </label>
        )}

        {needsSource && (
          <label>
            Source account *
            <select
              required
              value={sourceAccountId}
              onChange={(e) => setSourceAccountId(e.target.value)}
              disabled={accounts.isLoading}
            >
              <option value="">Select account...</option>
              {accounts.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.bank_name} · {a.account_number}
                  {a.available_balance != null ? ` (avail. ${formatMoney(a.available_balance)})` : ''}
                </option>
              ))}
            </select>
            <span className="hint">{ledger.reserveHint}</span>
            {accounts.error && <ErrorBox error={errorMessage(accounts.error)} />}
          </label>
        )}

        {isPaid && (
          <>
            <label>
              {ledger.paidOnLabel}
              <input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
              <span className="hint">Defaults to today if left blank</span>
            </label>
            <label>
              Check date *
              <input type="date" value={checkDate} required onChange={(e) => setCheckDate(e.target.value)} />
            </label>
            <label>
              Check no. / transaction ref.
              <input
                value={reference}
                placeholder="Leave blank to keep each payable's own reference"
                onChange={(e) => setReference(e.target.value)}
              />
              <span className="hint">When filled, every selected payable gets this reference.</span>
            </label>
          </>
        )}

        {!isAnytime && (
          <p className="muted small">
            {defaultAssignee
              ? `Each payable will be assigned to ${defaultAssignee.display_name} (default for ${nextStatus.name}).`
              : `Assignee follows the default binding for “${nextStatus.name}” in Users → Permissions.`}
          </p>
        )}

        {isAnytime && (
          <label>
            Assign to *
            <select
              required
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              disabled={assignees.isLoading}
            >
              <option value="">Select user...</option>
              {anytimeAssigneeChoices.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name}
                </option>
              ))}
            </select>
            <span className="hint">Anytime status (sort order 0) — every selected payable goes to this person.</span>
          </label>
        )}

        {error && <div className="alert error" style={{ whiteSpace: 'pre-line' }}>{error}</div>}
        {failures.length > 0 && (
          <div className="alert error">
            {failures.length} could not be changed and are still selected:
            <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.25rem' }}>
              {failures.map((f) => (
                <li key={f.payable.id}>
                  {rowLabel(f.payable)}: {f.error}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={running}>
            {progress
              ? `Updating ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
              : `Set ${payables.length} to ${nextStatus.name}`}
          </button>
          <button type="button" className="btn ghost" onClick={onClose} disabled={running}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
