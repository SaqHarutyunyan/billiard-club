# Project memory

## Product intent & audience

- Billiard hall management app for staff/owners: table/session management (active tables with Cancel/Finish), customers & profiles, product sales (New Sale page), debts (incl. manual debt), transactions, reports/analytics, calendar/date filtering, forgot-password flow.
- New Sale can include a linked billiard session; payable total = products + linked session after existing rounding and session discount.
- Multi-language UI: English, Armenian, Russian. Light/dark mode. Mobile layout supported.

## Brand personality & voice

- Functional, action-oriented UI; no strong brand voice established yet.

## Visual design & UX direction

- Card-based layout for tables; full-width vertically stacked action buttons with left-aligned text (apply to similar action groups).
- Dashboard as post-login landing page; nav to Customers, Transactions, Debts, End Session.
- Finish-session dialog: discount toggle next to the total; toggling reveals an integer discount input plus breakdown rows (calculated / discount / final); second toggle hides and resets discount to 0. Discount shown in session history as a negative amount.
- Split-between-players lives in one shared component (`SplitPayers.tsx`) used by both the finish dialog and the New Sale payment section. Button reveals player rows (2–8, min 2); each row = CustomerSelect + amount + Cash/Credit. "Split equally" divides the payable total into whole-dram shares, remainder to first rows; amounts editable; confirm/sale disabled until shares sum exactly to the payable total. Opening split mode hides single-customer and cash/credit fields; closing restores them.

## Decisions, constraints & rationale

- Billiard rounding rule (session amounts only; products exact): 0–299→0, 300–699→500, 700–999→1,000, then repeating +1,000 buckets. Final amount after discount never rounded again; individual split shares never rounded either.
- Discounts: stored in `billiard_sessions.discount_amount`; validated 0 ≤ discount ≤ calculated amount. If final amount is 0, session ends and discount is saved, but no sale/sale_item/transaction rows are created.
- Frozen-cost pattern: `create_sale` uses the cost frozen when the finish dialog opened (`p_total_cost`), rounds it, then subtracts discount — never recalculates from `now()`. Apply to future time-based session flows.
- Split flow (now covers both finish-session and New Sale): `session_payments` (session_id, sale_id, nullable customer_id, cash_amount, credit_amount), RLS like other tables. `create_sale` accepts `p_splits` jsonb (default NULL): when set, one sale + one session_payments row + one transaction per player, updates each player's debt and total_spending, finishes linked session if any; NULL keeps the normal single-customer path unchanged. `finish_session` takes `p_splits` jsonb similarly, all in one transaction.
- Server validation for splits: amounts ≥ 0, exact sum equals payable total, customer required for credit shares; client disables confirm until valid; duplicate-customer selection blocked.
- Debt/report consistency: `recompute_customer_debt` and customer/report pages derive spending and debt from per-player transaction rows, not shared sales rows — split sales counted once per player, never twice (a bug where recompute used sales rows was found and fixed). No sale-deletion/refund flow exists today.
- DB functions must not have duplicate/overloaded versions; drop old signatures first when deploying. Keep EXECUTE revoked from PUBLIC/anon, granted to authenticated.
- Env config file (database URL + anon key) required for build; if missing, built app throws at startup → white screen. Restore it from the deployed bundle if the sandbox resets, then rebuild. Recurs frequently.
- Build verification (typecheck + production build) after every change, plus runtime render verification. DB-level verification with rollback tests for rounding/discount/split paths; verify env config survived the build.
- Watch for declaration-order/temporal-dead-zone bugs when adding computed values to the finish dialog (recurring bug class).
- Data safety: never delete/reset the database, drop tables, or modify historical financial records; only non-destructive changes. New migrations are added, never old ones edited.
- Don't fix breakage by deleting features; fix underlying errors.

## Open questions & assumptions

- Cancel/Finish semantics: assumed to end active table sessions; exact workflow unconfirmed.
- Split flows verified at DB (rollback tests) and build level; actual click-through of the New Sale split UI in a real browser still needs manual confirmation.
- Full end-to-end flows (live login, session with products, Cash + Credit, multi-player split payment) still need real-browser confirmation.