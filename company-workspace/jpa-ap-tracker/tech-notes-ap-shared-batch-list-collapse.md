# AP list: one row per shared PDC batch

**Separate payable per invoice → One PDC for all** creates N payables linked by `shared_pdc_batch_id` (see `tech-notes-pdc-shared-batch-link.md`). Before this change the list showed N rows. It now shows one parent row per batch, and all siblings share one status.

One-payment / multi-invoice payables are unchanged: still one payable, expanded into invoice lines through `InvoiceLinesPanel`, with status on the payable.

## Files changed

| Area | Files |
|------|-------|
| List API | `server/lib/validation.ts` (`groupSharedPdc` query flag), `server/routes/ledgerDocuments.ts` (`documentSelect` extra columns, grouped list path, `shared_pdc_members`) |
| Types | `client/src/api.ts` (`Payable.shared_pdc_batch_id`, `Payable.shared_pdc_members`) |
| Grouping rules | `client/src/lib/sharedPdcRows.ts` (new: `rowMembers`, `hasMixedStatus`, `rowStatusTargets`, `sumMoney`) |
| List UI | `client/src/pages/PayablesPage.tsx` |
| Tests | `client/src/lib/sharedPdcRows.test.ts` (new, 7) |
| Proof | `scripts/prove-shared-batch-list-collapse.mjs` (new, 14 checks against a running stack) |

No migration. `BulkStatusChangeModal` and `StatusChangeModal` are reused unchanged.

## API: `GET /payables?groupSharedPdc=true`

The flag is opt-in. Without it the list is unchanged, so other callers (AI, reports, receivables) are unaffected. `PayablesPage` sends it for payables only.

- Grouping happens in SQL, after filters, with a window over `COALESCE(shared_pdc_batch_id, -id)`. A payable without a batch is its own group.
- **Representative row** = the lowest-id sibling that matches the filters. Its id is stable across sorts.
- **Group position** = its first sibling in the requested order (`min`/`max` of the sort column). For `sort=amount` it is the batch total. A batch is never split across pages.
- `total` counts rows (groups), so pagination is correct. `totalAmount` still sums every matching payable.
- Each representative with 2+ siblings gets `shared_pdc_members`: the full list row (same columns) for **every** sibling the user can see. The list filters do not apply to this. A non-admin sees siblings they are assigned to or created, the same rule as the list itself. A search hit on one sibling's invoice no. therefore returns the whole batch, and a sibling with a different status still appears.

## UI

**Parent row** (`members.length > 1`):

- Invoice: `N invoices · INV-A, INV-B, …` plus **One PDC for all**. Click the row or the chevron to expand.
- Due date: earliest sibling due date. Amount and gross: sibling sums, computed in cents.
- Status: one dropdown. Its options are the statuses **every** sibling allows (`rowStatusTargets`, the same intersection rule as bulk, so permissions and assignee checks apply per sibling). The cell shows **For all N invoices**.
- Files shows the total count. Actions say **Per invoice**, because Edit, History, Delete, and file preview are per payable and live in the expanded rows.

**Changing status on the parent** opens `BulkStatusChangeModal` with every sibling. It asks once for remarks, assignee, source account, and so on, and checks every sibling before writing. If any check fails, it changes nothing. It then sends the normal `PATCH /payables/:id/status` per sibling, so server validation, history, and notifications are unchanged. If the server refuses a sibling, the modal stays open and lists only the failed siblings with their reasons. The notice reads `X of N payables in the shared PDC batch set to …`.

**Diverged siblings** (legacy data, a partial failure, or a change made on Upcoming Release or by AI): the parent shows **Mixed statuses** and the distinct names, with no dropdown, and its checkbox is disabled. Each expanded sibling row gets its own status dropdown, which uses the single-row modal, until all siblings match again. Then the parent takes over. Nothing is applied silently.

**Bulk select:** the unit is the row. Ticking a parent selects every sibling id. A row counts as selected only when all its siblings are selected. The bar counts payables, and the bulk modal receives every sibling. The intersection rules are unchanged.

## Verify

```bash
cd jpa-ap-tracker
DATABASE_URL=postgres://placeholder/x npm test   # 115 passed (7 new)
npm run typecheck
npm run build:docker
APP_PORT=8080 docker compose -p jpa-ap-workspace up -d --force-recreate app
curl -s http://localhost:8080/api/health          # {"ok":true}
node scripts/prove-shared-batch-list-collapse.mjs # 14 PASS
node scripts/prove-pdc-shared-batch-link.mjs      # still all PASS
```

UI was driven in headless Brave on :8080. A 3-sibling batch showed 1 row (`3 invoices`, `One PDC for all`, `₱1,750.25`, `For all 3 invoices`), and expanding it showed 3 sibling rows. Parent → Cancelled opened the modal for all 3 and produced `3 of 3 … set to Cancelled`, and the server showed all 3 Cancelled. After one sibling was drifted back by API, the parent showed **Mixed statuses**, the parent dropdown was gone, the checkbox was disabled, and the 3 sibling rows had their own dropdowns.

Never run `docker compose` from this folder without `-p jpa-ap-workspace`. Without it, compose targets the CEO stack `jpa-ap-tracker` on :8067. Never use `down -v`.

## Known limits

- The summary line ("N payables") counts list rows, so a 3-sibling batch counts as 1. The total amount still covers all 3.
- Applying status to a batch is not atomic. A server refusal partway through leaves the batch mixed, and the UI then says so.
- Siblings the user cannot see (assigned to and created by someone else) are not in `shared_pdc_members`. The parent then moves only the visible ones. Normally every sibling has the same creator and assignee.
- Legacy mode-B payables without a `shared_pdc_batch_id` (created before migration 038) still list as separate rows.
- **Upcoming Release** (`UpcomingReleasePage`) and the server-side AI payable actions still change one payable at a time and do not cascade to siblings. A batch changed there shows as mixed on Payables until it is aligned.
