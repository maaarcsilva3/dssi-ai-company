# QA: AP list collapses a shared PDC batch into one parent row

**Verdict: CONDITIONAL GO** for the workspace stack (`jpa-ap-workspace`, :8080). Promotion to the CEO stack (:8067) is a separate, CEO-approved deploy.

Reviewed 2026-11-28 by QA against `tech-notes-ap-shared-batch-list-collapse.md`, `server/routes/ledgerDocuments.ts` (grouped list path), `client/src/lib/sharedPdcRows.ts`, and `client/src/pages/PayablesPage.tsx`.

## Scope under test

- **In scope:** payables created with **Separate payable per invoice → One PDC for all** (linked by `shared_pdc_batch_id`). They list as one parent row, expand to show siblings, and a status change on the parent applies to every sibling.
- **Regression:** a one-payment, multi-invoice payable still lists as one row and expands into invoice lines (`InvoiceLinesPanel`).
- **Out of scope:** Upcoming Release page, AI payable actions, receivables. The list API change is opt-in (`groupSharedPdc=true`), so these callers are unaffected.

## Acceptance criteria and evidence

| AC | Criterion | Evidence (re-run by QA unless noted) | Result |
| --- | --- | --- | --- |
| AC1 | A shared batch of N payables lists as 1 row | Proof script: grouped list returns 1 row, lowest id, 3 members | PASS |
| AC2 | Expanding the parent shows every sibling | API returns all 3 in `shared_pdc_members`; UI renders one sub-row per member (code read). Headless UI run by Eng only | PASS (UI by Eng) |
| AC3 | Status on the parent updates all siblings | Parent opens `BulkStatusChangeModal` with every member; per-sibling PATCH. Eng UI run: `3 of 3 … set to Cancelled`. Proof: align → all siblings Cancelled | PASS (UI by Eng) |
| AC4 | Mixed sibling statuses block the parent dropdown | `rowStatusTargets` returns `[]` when mixed (unit test); parent shows **Mixed statuses**, checkbox disabled, siblings get their own dropdowns (code read). Proof: diverge, then open filter still shows both statuses | PASS |
| AC5 | One-payment multi-invoice expand is unchanged | QA created a throwaway 2-invoice Bank Deposit payable on :8080: grouped list gave 1 row, `invoice_count=2`, no `shared_pdc_members`, `batch=null`; searching line B returned the same row; then deleted it. UI path is `multi && !batch` → `InvoiceLinesPanel` (code read) | PASS (API); UI click not re-driven |
| AC6 | Pagination and totals stay correct | Proof: `pageSize=1` sort by amount keeps the batch on one page; `totalAmount` = 1750.25 (all siblings) | PASS |
| AC7 | Ungrouped callers are unchanged | Proof: list without the flag returns 3 rows | PASS |

## Quality gates

| Gate | Command / check | Result |
| --- | --- | --- |
| G1 Unit tests | `DATABASE_URL=postgres://placeholder/x npm test` | **115/115**, 14 files (7 new in `sharedPdcRows.test.ts`) |
| G2 Typecheck | `npm run typecheck` (client + server) | Clean |
| G3 Workspace health | `curl http://localhost:8080/api/health` | `{"ok":true}`; container healthy |
| G4 New proof | `node scripts/prove-shared-batch-list-collapse.mjs` | **14/14 PASS**, fixtures cleaned up |
| G5 Prior proof | `node scripts/prove-pdc-shared-batch-link.mjs` | **5/5 PASS**, fixtures cleaned up |
| G6 Multi-invoice regression | QA throwaway fixture (AC5) | PASS (API) |
| G7 CEO stack untouched | `docker ps`: `jpa-ap-tracker-app-1` on :8067 | Not touched; no volumes wiped |
| G8 Manual UI, admin and staff | See conditions | **OPEN** |

## Edge and failure cases

| Case | Behavior | Assessment |
| --- | --- | --- |
| Server refuses a sibling partway through | Modal stays open with only the failed siblings; the batch shows Mixed | Acceptable. Not atomic (documented) |
| Status filter matches only some siblings | Row = lowest matching sibling; members include all, so Mixed is visible | Correct (proven) |
| Search hits one sibling's invoice no. | Whole batch returned | Correct (proven) |
| Staff sees only some siblings | Members limited to visible siblings; parent moves only those. If only 1 is visible, it shows as a plain row | Documented limit; **not exercised by any proof** |
| Change made on Upcoming Release or by AI | Only one sibling moves; Payables shows Mixed until aligned | Documented limit; product decision |
| Legacy batch without `shared_pdc_batch_id` (before migration 038) | Still N rows | Documented limit |
| Draft sibling in a non-draft batch | Sibling query has no `is_draft` filter, so a draft sibling would count in the parent sum and status | Minor; unlikely because batch create sets one `is_draft` for all |
| Retry after partial failure | Notice reads `1 of 1 …` instead of the cumulative `3 of 3` | Minor, cosmetic |

## Manual vs automated

- **Automated (green):** grouping rules (unit), grouped API shape, pagination, totals, search, diverge/align (proof script), one-payment multi-invoice API shape (QA fixture).
- **Manual (needed):** visual expand of a multi-invoice payable, staff-role behavior, and the partial-failure modal UX. These need a browser session and a second user, and no proof covers them.

## Severity rubric

- **Critical:** wrong money total, a status written to a payable the user didn't choose, or data loss. *None found.*
- **Major:** a batch split across rows or pages, the parent dropdown shown while siblings differ, or the multi-invoice expand broken. *None found.*
- **Minor:** cosmetic notice wording, or unlikely data states (draft sibling). *2 found, listed above. Neither blocks.*

## Top risks

1. **Silent drift from other surfaces.** Upcoming Release and AI actions change one sibling at a time. Every such change makes the batch Mixed, and a user must align siblings by hand. This is visible, not silent, but expect user confusion.
2. **Non-atomic batch apply.** A refusal partway through leaves a batch half-moved. The UI says so, but the retry notice understates progress (`1 of 1`).
3. **Staff partial visibility is untested.** If siblings ever have different assignees, staff move only the ones they can see, and no proof covers this path.

## Go / no-go

**CONDITIONAL GO** on :8080. Conditions to clear before promoting to :8067:

1. **Manual admin click-through on :8080 (about 5 min):** expand a one-payment multi-invoice payable and confirm the invoice lines panel renders; expand a 3-sibling batch and change the parent status.
2. **Staff smoke (about 5 min):** log in as a staff user assigned to a batch, confirm the parent dropdown appears and applies to all siblings.
3. **CEO acknowledges the known limits** in "Decisions for CEO".

No blockers. The minor defects can ship and be fixed later.

## Decisions for CEO

- **NEEDS CEO:** Should status changes on Upcoming Release and from AI actions cascade to every sibling, or is "shows Mixed, align by hand" acceptable for now?
- **NEEDS CEO:** The summary line counts a 3-sibling batch as 1 payable, while the total amount includes all 3. Is that acceptable, or should the count show payables?
- **NEEDS CEO:** Approve the separate deploy to the CEO stack (:8067) once conditions 1 and 2 pass.
