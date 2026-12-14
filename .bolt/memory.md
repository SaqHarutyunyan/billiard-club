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

## Decisions, constraints & rationale

- Billiard rounding rule (session amounts only; products exact): 0–299→0, 300–699→500, 700–999→1,000, then repeating +1,000 buckets. Final amount after discount is never rounded again.
- Discounts: stored in `billiard_sessions.discount_amount`; validated 0 ≤ discount ≤ calculated amount; Cash/credit/split inputs update to final amount immediately. If final amount is 0, session ends and discount is saved, but no sale/sale_item/transaction rows are created.
- Frozen-cost pattern: `create_sale` uses the cost frozen when the finish dialog opened (passed as `p_total_cost`), rounds it, then subtracts discount — never recalculates from `now()`. Prevents payment validation failures from time-based price drift. Apply this pattern to future time-based session flows.
- DB functions must not have duplicate/overloaded versions ("could not choose the best candidate function" bugs for `create_sale`/`finish_session`); drop old signatures first when deploying new ones. Keep EXECUTE revoked from PUBLIC/anon, granted to authenticated.
- Env config file (database URL + anon key) required for build; if missing, built app throws at startup → white screen. Restore it from the deployed bundle if the sandbox resets, then rebuild.
- Build verification (typecheck + production build) after every change, plus runtime render verification — a successful build alone isn't sufficient. DB-level verification (test function calls) is also used for logic like rounding/discount paths.
- Data safety: never delete/reset the database, drop tables, or modify historical financial records; only non-destructive changes. New migrations are added, never old ones edited.
- Don't fix breakage by deleting features; fix underlying errors.

## Open questions & assumptions

- Cancel/Finish semantics: assumed to end active table sessions; exact workflow unconfirmed.
- Discount flow: DB math verified; actual dialog click-through in a real browser still needs manual confirmation.
- Full end-to-end flows (live login, session with products, Cash + Credit) still need real-browser confirmation.