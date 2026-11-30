## Objective
Fix Payables list so Separate payable per invoice → One PDC for all shows as one expandable parent row with shared status; keep One-payment multi-invoice expand.

## What we did
- **Engineer:** Opt-in `groupSharedPdc` list grouping by `shared_pdc_batch_id`; parent row expand + status applies to all siblings; mixed statuses block parent until aligned; One-payment path unchanged.
- **QA:** CONDITIONAL GO — automated gates green; admin/staff browser smoke and deploy decision still open before :8067.
- **COO:** Reconfirmed 115/115 tests and :8080 health.

## Deliverables
- Eng: JPA AP — shared PDC batch list collapse (`jpa-ap-tracker/tech-notes-ap-shared-batch-list-collapse.md`)
- QA: CONDITIONAL GO (`jpa-ap-tracker/qa-ap-shared-batch-list-collapse.md`)

## Decisions needed
1. Smoke on http://127.0.0.1:8080: create Separate + One PDC for all (2+ invoices) → expect 1 row → expand → parent status updates all.
2. Should Upcoming Release / AI status changes also cascade to all batch siblings? (Today: Payables parent only; other screens can leave Mixed.)
3. Promote to real :8067 data after backup?

## Next steps
1. CEO UI smoke on :8080 for this batch mode.
2. Optional staff smoke per QA.
3. Deploy decision for :8067.
