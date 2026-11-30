## Objective
Ship three JPA AP Tracker changes: payables multi-select bulk status (intersection of role-allowed transitions), one list row for one-payment/multi-invoice with expand + parent status, and live PH amount masking that fixes Separate payable gross split.

## What we did
- **Engineer (poteto-mode Feature owner):** Root-caused Separate split (`Number("1,234")` → NaN); shipped `AmountInput` + `parseAmount` across money fields; create-form multi-invoice in one-payment mode; Payables list expand + bulk status via shared `payableStatus` helpers and `BulkStatusChangeModal`; Docker proof stack on :8080.
- **QA:** Code + gate review; CONDITIONAL GO for :8080 review; staff bulk smoke + backup required before promoting over :8067 real data.
- **COO:** Verified 108/108 tests and `/api/health` on :8080; logged deliverables; noted deploy isolation from existing :8067 stack.

## Deliverables
- Eng product-build: JPA AP — bulk status, collapse multi-invoice, amount mask (`jpa-ap-tracker/tech-notes-ap-bulk-collapse-amount.md`)
- QA plan: JPA AP bulk/collapse/amount — CONDITIONAL GO (`jpa-ap-tracker/qa-ap-bulk-collapse-amount.md`)

## Decisions needed
1. **Promote to real data?** Keep reviewing on :8080 (fresh DB), or after backup move this build onto the :8067/`jpa-ap-tracker` stack?
2. **Staff bulk smoke OK?** QA wants a short non-admin bulk pass (cancel, require_file, one refusal) before promote.
3. **Split remainder:** last invoice gets leftover centavos (current: 666.66 / 666.66 / 666.68) — keep, or redistribute?
4. **Bulk select scope:** current page only (50 rows) enough, or select-across-pages later?

## Next steps
1. CEO smoke on http://127.0.0.1:8080 (amount/Separate, multi-invoice row expand, bulk status).
2. Optional staff bulk smoke per QA conditions.
3. If promote: `pg_dump` :8067, then deploy with project `jpa-ap-tracker` — never `docker compose down -v`.
