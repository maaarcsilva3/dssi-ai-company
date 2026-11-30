# QA readiness: AP bulk status, one row per payment, masked amounts

**QA owner:** qa · **Date:** 2026-11-28 · **Build under test:** compose project `jpa-ap-workspace` on :8080 (fresh DB), source `company-workspace/jpa-ap-tracker`

## Verdict: CONDITIONAL GO

All automated gates pass. Eng's UI proofs are real Playwright scripts that also assert server state, and code review found no blockers. Two conditions apply before this build replaces the CEO's real-data stack on :8067 (see Go / no-go). For UAT on :8080, it is GO now.

## Scope under test

| # | CEO-approved behavior | Code |
|---|---|---|
| F1 | Multi-select checkboxes on Payables. Bulk move to ONE status. Dropdown = intersection of each selected row's allowed next statuses, using the same rules as the single-row dropdown. | `PayablesPage.tsx` (`statusTargetsFor`, `bulkAllowedIds`), `lib/payableStatus.ts` (`allowedPayableStatusIdsForRow`, `commonStatusIds`), `BulkStatusChangeModal.tsx` |
| F2 | One payment with multiple invoices = one list row. Clicking it expands the invoices. Status lives on the parent and applies to all invoices. The create form allows **+ Add invoice** in one-payment mode. | `PayablesPage.tsx` (`toggleExpand`, "For all N invoices"), `PayableFormPage.tsx` (header = read-only sum) |
| F3 | `AmountInput` live PH mask (1,234.56) on money fields. Separate-payable split bug fixed (`Number("1,234.00")` → NaN). | `format.ts` (`maskAmount`, `parseAmount`, `caretAfterMask`, `formatAmountOnBlur`), `components.tsx` (`AmountInput`), `tax.ts` (`splitGross`) |

Out of scope: server or migration changes (none in this change). The older :8067 stack was not tested.

## Acceptance criteria mapped to evidence

| AC | Criterion (from CEO objective) | Evidence | Result |
|---|---|---|---|
| F1-a | Checkbox per row and select-all for users who can change status. A row is disabled when the user has no target for it. | Code: `showSelect`, `disabled={statusTargets.length === 0}`. Screenshot `/tmp/ap-ui-proof/c-after-bulk.png` shows the checkbox column and the "2 selected · ₱5,075.06" bar. | PASS |
| F1-b | Bulk sets exactly ONE status. | One `StatusSelect` in the bulk bar feeds one `nextStatus` into the modal. | PASS |
| F1-c | Dropdown = intersection of row-allowed statuses. | Unit tests: `commonStatusIds` 3 cases. UI proof `ui-list-bulk.mjs`: 2 rows at For review give the intersection; adding a sort-30 row narrows it; mixed stages narrow further and exclude "Create Check for Deposit" for the row already there. | PASS |
| F1-d | Same rules as single-row (workflow steps, staff `payable_status_ids`, admin or assignee). | The bulk list and the row dropdown call the same `statusTargetsFor`. Unit test: one row selected gives the single-row list; staff filter test. Server re-checks every PATCH (`assertCanAccessPayable`, `assertCanChangeAssignedStatus`, `assertCanSetPayableStatus`, `assertPayableStatusTransition`, destination gates). | PASS for admin in UI. Staff role: unit test only (see Residual risk 2). |
| F1-e | Bulk asks for what the single-row modal asks and validates every row before writing. | Code review of `problems()`: remarks, check date, source account, assignee, custom fields, references, attachments, PDC balance. UI proof: a blank source account blocks submit. | PASS (only the source-account path is UI-proven) |
| F2-a | One list row per payment, status cell reads "For all N invoices". | UI proof: one parent row, text "For all 2 invoices". Visible in the screenshot. | PASS |
| F2-b | Click expands invoices, second click collapses. Links, buttons, checkboxes, and selects keep their own behavior. | UI proof: expand shows M1 and M2, collapse hides them. Code: `closest('a, button, input, select, textarea, label')` guard. The chevron button and the row handler do not double-toggle. | PASS |
| F2-c | Status on the parent applies to all invoices. | Status is a column on the payable, not on invoices. Bulk moved the multi-invoice payable as one unit (server check in the proof). | PASS |
| F2-d | **+ Add invoice** works on create in one-payment mode. Header = sum. | UI proof: 1000 + 2500.5 gives a read-only header of `3,500.50`. Server stored 1 payable, 2 invoices, gross `3500.50`. | PASS |
| F3-a | Live mask on money fields (comma thousands, 2 dp; fuel liters 3 dp, price 4 dp). | 17 unit tests (mask, parse, blur, caret, split). UI proof: `abc1234567.891x` → `1,234,567.89`; paste `PHP 5,000.50abc` → `5,000.50`. `AmountInput` is used in 8 pages and the PDC panel. | PASS |
| F3-b | Separate split works with a comma-formatted amount, including the second time. | Regression test `splitGross('1,234.00', 3)`. UI proof: blur, then Separate gives `617,283.94 / 617,283.95`; retyped `2,000` re-splits; server stored `1666.83 / 1666.83 / 1666.84`. | PASS |
| F3-c | Server accepts comma-formatted values on every masked field. | Code: every money field in `validation.ts` and `arValidation.ts` uses `money`, which strips commas. Fuel fields use `optionalPositiveDecimal`, which strips commas too. PDC payload strips commas before `Number()`. No client `Number()` reads of masked input remain; the remaining `Number()` calls read server values. | PASS |

## Quality gates

| Gate | Pass condition | Evidence (QA re-run 2026-11-28 14:34–14:36 +08) | Result |
|---|---|---|---|
| G1 Unit tests | All green | `DATABASE_URL=postgres://x:x@localhost:5432/x npm test` → **13 files, 108/108 passed** (includes `format.test.ts` 17 and `payableStatus.test.ts` 6) | PASS |
| G2 Typecheck | Exit 0, client and server | `npm run typecheck` → exit 0 | PASS |
| G3 Health | `{"ok":true}` | `curl :8080/api/health` → `{"ok":true}`. `jpa-ap-workspace-app-1` and `-db-1` healthy. | PASS |
| G4 Deployed bundle contains the feature | New strings present in the served JS | Served bundle contains "No status fits every selected row", "For all ", "Nothing was changed" | PASS |
| G5 UI proof of the 3 features on :8080 | Scripted assertions incl. server state | `/tmp/ap-ui-proof/ui-amount.mjs`, `ui-list-bulk.mjs`, `ui-single-edit.mjs` plus 2 screenshots, timestamped 14:28–14:32, after the 14:27 deploy. QA read the assertions and the bulk screenshot; they match the claims. **Not re-run by QA** (they write fixtures). | PASS (eng-run, QA-reviewed) |
| G6 CEO data untouched | :8067 containers not recreated, volumes intact | `jpa-ap-tracker-app-1`/`db-1` created 2026-11-17, restarted 06:16 UTC (before the :8080 stack came up at 06:26), restarts=0, working dir `~/Desktop/JPA/jpa-ap-tracker`. Volumes `jpa-ap-tracker_pgdata` and `_uploads` exist. | PASS |
| G7 No server-side auth regression | Bulk uses the existing guarded endpoint | Bulk calls the same `PATCH /:id/status` as single-row. All server checks run per row. `POST /releases/set-status` is not used. | PASS |
| G8 Bulk failure paths (partial failure, require_file, custom fields, paid, cancel, PDC pre-check) | Exercised in UI | Code review only. No UI run. | **OPEN** (condition 1) |
| G9 Staff (non-admin) bulk | Intersection respects `payable_status_ids` in UI | Unit test only. All UI proofs ran as admin. | **OPEN** (condition 1) |

## Edge and failure cases

Reviewed in code. **(P)** = proven by a run, **(C)** = code reading only.

**Bulk (F1)**
- Select-all covers only the current page (50 rows). Changing page, filter, or sort clears the selection, because selection is keyed to the URL view. **(C)** This is by design, but more than 50 rows needs multiple passes.
- Server refuses a row mid-run: moved rows are deselected, refused rows stay selected with a reason, and a retry sends only the remaining rows. **(C)** Not atomic.
- With files: upload succeeds, then the status PATCH fails. The attachment stays on that payable. A retry skips re-uploading (`uploadedTo`). **(C)** If the user abandons, an orphan attachment remains.
- Several rows moved to "Create Check for Deposit" on one source account: each PATCH reserves funds in sequence, so later rows may fail on balance. Handled by the partial-failure path. **(C)**
- Modal cannot be closed (Esc or backdrop) and submit is disabled while running, so no double submit. **(C)**
- Paid with a blank reference keeps each payable's own reference. A filled reference overwrites all of them. **(C)**
- Notifications fire once per payable (same as single-row). A 50-row bulk sends 50 notifications. **(C)**

**Collapse (F2)**
- Only one row can be expanded at a time. A click on the padding of the checkbox cell (not the box itself) toggles expand. **(C)** Minor.
- Single-invoice rows ignore row clicks (`if (!multi) return`). **(C)**

**Amount (F3)**
- Negative sign, letters, extra dots, and a third decimal are stripped. **(P)** for letters and the 3rd decimal, unit tests for the rest.
- European paste `1.234,56` becomes `1.23` silently. **(C)** Low likelihood for PH users.
- The mask allows 12 integer digits, but the server allows only 10 for fuel liters and price, so an 11-digit liters value gets a server error. **(C)** Unrealistic value.
- Edit mode: fuel liters and price load raw (e.g. `1234.000`, no comma) until the user edits them. Invoice grosses load formatted. **(C)** Cosmetic.
- `splitGross` puts all leftover centavos on the last part (`2,000 / 3` → `666.66, 666.66, 666.68`). The parts always sum to the total (unit test). **(P)** The CEO may prefer `666.67, 666.67, 666.66`.
- Split rows are read-only in Separate mode, so the parts cannot drift from the header total. **(C)**
- Switching Separate → One-payment collapses to one invoice with the header amount. One-payment with several invoices → Separate replaces them with an equal split (documented). Per-invoice details entered before the switch are lost. **(C)**

## Residual risks (ranked)

1. **Untested bulk branches (G8).** Partial failure, require_file upload, custom fields, paid, cancel, and the PDC pre-check have not been exercised in a UI run. The server still validates each row, so the worst case is a confusing error, not bad data. Severity if broken: major.
2. **Staff-role bulk not UI-proven (G9).** The code path is shared with the single-row dropdown and the server enforces permissions, so the risk is low, but the CEO's users are mostly staff.
3. **Promotion to :8067 applies more than this change.** This checkout carries newer migrations than the CEO's stack (per the tech notes). Promoting it runs all of them against real data. A mistaken `docker compose up` without `-p`, or `down -v`, would hit the CEO volumes.
4. **Bulk is not atomic.** Mid-run refusals leave a split batch, plus possible orphan attachments. These are visible and retryable, but users may misread a partial result.
5. **Mask covers non-AP pages** (AR billing, liquidations, petty cash, source accounts, PDC panel). The server accepts commas everywhere (verified in code), but only AP forms were exercised in the UI. Source-account initial deposit with commas was exercised through the API only.

## Manual vs automated

| Area | Automated now | Manual (needed) | Why |
|---|---|---|---|
| Mask, parse, split, caret | Vitest (17) | — | Pure functions, cheap to pin |
| Status intersection rules | Vitest (6) | Staff-user smoke on :8080 | Role data lives in DB and session |
| Bulk happy path, collapse, one-payment create | Eng Playwright scripts in `/tmp` (not in repo, not in CI) | — | Throwaway: they live in `/tmp` and will be lost |
| Bulk failure branches | — | Condition 1 smoke | Needs seeded statuses with require_file and custom fields |
| Non-AP masked forms | — | One save each on AR billing, petty cash, liquidation | Low risk, server verified in code |

Recommendation (later, not a blocker): move `/tmp/ap-ui-proof/*.mjs` into the repo as smoke tests so G5 can be re-run.

## Severity rubric

- **Critical:** wrong amount stored, status changed on an unselected row, permission bypass, or CEO data or volumes touched. Blocks release.
- **Major:** a bulk branch errors or writes partially without telling the user, a split or sum is off by a centavo or more, or the row expand blocks a link or button. Blocks promotion to :8067.
- **Minor:** cosmetic formatting (raw fuel values in edit), caret jumps, click-target quirks. Ship and fix later.

## Go / no-go

- **:8080 UAT: GO.** All binary gates G1–G7 pass, and no critical or major defect was found.
- **Promotion to the CEO's :8067 real-data stack: CONDITIONAL GO.** Conditions:
  1. **Bulk smoke as a staff user on :8080, about 10 minutes.** (a) Bulk-cancel 2 rows: remarks are required, both move. (b) Bulk to a `require_file` status with a file: the file is attached to both. (c) Force one refusal (e.g. a row without a reference going to paid, or insufficient source balance): the other row moves, the refused row stays selected with a reason. (d) As staff, confirm the bulk dropdown never offers a status the row dropdown hides. Closes G8 and G9.
  2. **Back up before promoting:** `pg_dump` from `jpa-ap-tracker-db-1` and a copy of the `jpa-ap-tracker_uploads` volume, then deploy with `-p jpa-ap-tracker` and never use `down -v`.
- **Blockers:** none.

## Decisions for CEO

1. **NEEDS CEO:** Promote this build to your :8067 stack (real data, runs pending migrations), or keep reviewing on :8080 first?
2. **NEEDS CEO:** Split rounding. Keep "last part takes leftover centavos" (`666.66, 666.66, 666.68`) or spread them (`666.67, 666.67, 666.66`)?
3. **NEEDS CEO:** Is bulk limited to one page (50 rows) acceptable, or do you need select-across-pages?
