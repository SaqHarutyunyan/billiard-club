# Project memory

## Product intent & audience

- Billiard hall management app for staff/owners: table/session management (active tables with Cancel/Finish), customers & profiles, product sales, debts (incl. manual debt), transactions, reports/analytics, calendar/date filtering, forgot-password flow.
- Multi-language UI: English, Armenian, Russian. Light/dark mode. Mobile layout supported.

## Brand personality & voice

- Functional, action-oriented UI; no strong brand voice established yet.

## Visual design & UX direction

- Card-based layout for tables; full-width vertically stacked action buttons with left-aligned text (apply to similar action groups).
- Dashboard as post-login landing page; nav to Customers, Transactions, Debts, End Session.
- Finish-session dialog: discount toggle button sits next to the total; toggling reveals an integer discount input plus breakdown rows (calculated / discount / final); second toggle hides and resets discount to 0. Discount shown in session history as a negative amount.
- Split-between-players UI: button reveals player rows (start at 2, min 2, max 8); each row = CustomerSelect + amount + Cash/Credit. "Split equally" divides final amount into whole-dram shares, remainder to first rows. Amounts editable; "End session" disabled until shares sum exactly to the final amount.

## Decisions, constraints & rationale

- Billiard rounding rule (session amounts only; products exact): 0–299→0, 300–699→500, 700–999→1,000, then repeating +1,000 buckets. Final amount after discount is never rounded again; individual split shares are never rounded either.
- Discounts: stored in `billiard_sessions.discount_amount`; validated 0 ≤ discount ≤ calculated amount; Cash/credit/split inputs update to final amount immediately. If final amount is 0, session ends and discount is saved, but no sale/sale_item/transaction rows are created.
- Frozen-cost pattern: `create_sale` uses the cost frozen when the finish dialog opened (passed as `p_total_cost`), rounds it, then subtracts discount — never recalculates from `now()`. Apply to future time-based session flows.
- Split flow: `session_payments` table (session_id, sale_id, nullable customer_id, cash_amount, credit_amount), RLS like other tables. `finish_session` takes `p_splits` jsonb and does everything in one transaction: one sale per session, one session_payments row + one transaction per player, updates each player's debt and total_spending. Server validates amounts ≥ 0, exact sum, customer required for credit shares; client disables End session until valid; duplicate-customer selection blocked. Single-customer flow unchanged.
- Debt/report consistency: `recompute_customer_debt` and customer/report pages derive from per-player transaction rows and sales without customer in split mode — split sessions counted once per player, never twice. No sale-deletion/refund flow exists today.
- DB functions must not have duplicate/overloaded versions; drop old signatures first when deploying. Keep EXECUTE revoked from PUBLIC/anon, granted to authenticated.
- Env config file (database URL + anon key) required for build; if missing, built app throws at startup → white screen. Restore it from the deployed bundle if the sandbox resets, then rebuild. This has happened more than once.
- Build verification (typecheck + production build) after every change, plus runtime render verification. DB-level verification (test function calls) for logic like rounding/discount/split paths. Also verify the build kept the env config.
- Watch for declaration-order/temporal-dead-zone bugs when adding computed values to the finish dialog (recurring bug class).
- Data safety: never delete/reset the database, drop tables, or modify historical financial records; only non-destructive changes. New migrations are added, never old ones edited.
- Don't fix breakage by deleting features; fix underlying errors.

## Open questions & assumptions

- Cancel/Finish semantics: assumed to end active table sessions; exact workflow unconfirmed.
- Discount and split flows verified at DB and build level; actual dialog click-through in a real browser still needs manual confirmation.
- Full end-to-end flows (live login, session with products, Cash + Credit, multi-player split payment) still need real-browser confirmation.