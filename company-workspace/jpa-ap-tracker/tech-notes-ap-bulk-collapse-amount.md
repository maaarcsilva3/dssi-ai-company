# AP: bulk status, one row per payment, masked amounts

Three CEO-approved changes, shipped together.

## Files changed

| Area | Files |
|------|-------|
| Amount mask | `client/src/format.ts` (`parseAmount`, `maskAmount`, `caretAfterMask`, `formatAmountOnBlur`), `client/src/components.tsx` (`AmountInput`), `client/src/tax.ts` (`splitGross` uses `parseAmount`) |
| Money fields on `AmountInput` | `PayableFormPage.tsx` (amount, invoice gross, fuel liters ×3 decimals, price ×4 decimals), `PdcSchedulePanel.tsx`, `SourceAccountsPage.tsx`, `PettyCashPage.tsx`, `LiquidationsPage.tsx`, `LiquidationDetailPage.tsx`, `ReceivablesBillingPage.tsx` |
| Separate-split bug | `client/src/pages/PayableFormPage.tsx`, `client/src/tax.ts` |
| One row per payment | `client/src/pages/PayablesPage.tsx`, `client/src/pages/PayableFormPage.tsx`, `client/src/styles.css` |
| Status rules (shared) | `client/src/lib/payableStatus.ts` (new: `allowedPayableStatusIdsForRow`, `commonStatusIds`, `needsPdcSchedule`), `client/src/components/StatusChangeModal.tsx` (`statusRequirements`, `sendStatusChange`), `client/src/pages/UpcomingReleasePage.tsx` |
| Bulk status | `client/src/components/BulkStatusChangeModal.tsx` (new), `client/src/pages/PayablesPage.tsx` |
| Tests | `client/src/format.test.ts` (new, 17), `client/src/lib/payableStatus.test.ts` (new, 6) |

No server or migration changes.

## Separate-split bug: root cause

`rebuildSplitInvoices` divided the amount with `Number(total)`. `Number("1,234.00")` is `NaN`, so every split gross came out blank. The first try worked because the field held `1234` until blur. Blur formatting added the comma, and clicking the **Separate** radio blurs the field first. Typing a comma by hand broke it the same way.

Fix: one parser, `parseAmount` in `format.ts`, strips commas, and every amount read goes through it (`splitGross`, line totals, fuel total, save validation). The form also had two copies of the gross: the header amount and the invoice rows, and save overwrote the rows with the header. Now the header amount exists only in separate mode, as the total being split. In one-payment mode the invoice rows own their gross. Regression test: `splitGross('1,234.00', 3)` → `411.33, 411.33, 411.34`.

## Amount inputs

`AmountInput` masks on every keystroke and paste: digits and one dot only, comma thousands, 2 decimals (fuel liters 3, price per liter 4), at most 12 integer digits to match the server's money columns. Blur completes the decimals (`1,234.5` → `1,234.50`). The caret stays beside the same digit while commas are inserted. The server already strips commas in its `money` schema, so submitted values need no extra conversion.

## One row per payment

Status already lived on the payable, and the list already returned one row per payable. What was missing:

- **Create:** in **One payment for multiple invoices** mode, **+ Add invoice** now works on create (before, only edit allowed it). The header amount becomes the read-only sum of the invoice grosses.
- **List:** clicking anywhere on a multi-invoice row expands or collapses its invoices. Clicks on links, buttons, checkboxes, and selects keep their own behavior. The status cell shows **For all N invoices**.

## Bulk status

- A checkbox column appears for users who can change payable status. A row's checkbox is disabled when that user has no allowed target for it.
- Selecting rows shows a bar with the count, the total, and **Set status to**. The dropdown lists only the statuses every selected row allows: the intersection of each row's own dropdown, using the same rules (workflow steps, staff `payable_status_ids`, admin or assignee).
- Choosing a status opens a modal that asks once for what the single-row modal asks: remarks (required for cancel), custom fields, file upload for `require_file` statuses, source account for **Create Check for Deposit**, check date and paid-on date for paid, and assignee for anytime statuses. A blank reference keeps each payable's own. Files picked are attached to every selected payable.
- Before writing anything, the modal checks every row: required fields, missing references, missing attachments, and balanced PDC schedules for PDC payables entering sort order 20 or 30. If any row fails, it shows the list and changes nothing.
- It then sends the same `PATCH /payables/:id/status` as the single-row modal, one payable at a time, so server validation, history, and notifications are unchanged. If the server refuses a row, that row stays selected with its reason. Running it again changes only the rows that remain.
- The existing `POST /releases/set-status` endpoint is not used. It refuses `require_file` and custom-field statuses and sends no notifications.

## Verify

Proven on the Docker build (:8080) by driving the UI in a headless Chromium browser (Brave):

1. **Split:** type `abc1234567.891x` → `1,234,567.89`; blur; **Separate** → `617,283.94 / 617,283.95`; How many 3 → `411,522.63` ×3; retype `2,000` → `666.66 / 666.66 / 666.68`; paste `PHP 5,000.50abc` → `5,000.50` and `1,666.83 / 1,666.83 / 1,666.84`; save → server stores those three grosses.
2. **One row:** amount `1000`, **+ Add invoice**, second gross `2500.5` → header `3,500.50`; save → one payable, 2 invoices, gross `3500.50`; list shows one row with **For all 2 invoices**; row click expands both invoices, second click collapses.
3. **Bulk:** two For review rows offer `Cancelled, Rejected, Create Check for Deposit`; a row at **Create Check for Deposit** plus a For review row offers only `Cancelled, Rejected`. Bulk to **Create Check for Deposit** with no account is blocked by the form; with an account, both move with that source account, and the unselected row is untouched.
4. **Unchanged paths:** single-row cancel through the row dropdown, and edit-mode invoice gross `3,000` saves `4000.00`.

## Commands

```bash
cd jpa-ap-tracker
npm test            # 1 file needs DATABASE_URL set (any value) to load; unrelated to this change
npm run typecheck
npm run build:docker
APP_PORT=8080 docker compose -p jpa-ap-workspace up -d
curl -s http://localhost:8080/api/health   # {"ok":true}
```

This Mac also runs an older checkout (`~/Desktop/JPA/jpa-ap-tracker`) as compose project `jpa-ap-tracker` on :8067, with its own data volumes. Running `docker compose up` from this folder without `-p` would replace that stack and apply newer migrations to its database. Never use `docker compose down -v` (deletes the `pgdata` and `uploads` volumes).

## Known limits

- The mask covers every money field, including AR billing, liquidations, petty cash, and source accounts, not only AP.
- Bulk is not atomic. The check before writing catches the known rejections. A server refusal mid-run leaves the remaining rows selected for a retry.
- On create, switching from one-payment with several invoices to **Separate payable per invoice** replaces them with an equal split of their total.
- Clearing **How many** resets it to 2 (as before).
