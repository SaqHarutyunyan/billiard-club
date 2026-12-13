# Project memory

## Product intent & audience

- Billiard hall management app for staff/owners: table/session management (active tables with Cancel/Finish), customers & profiles, product sales, debts (incl. manual debt), transactions, reports/analytics, calendar/date filtering, forgot-password flow.
- Multi-language UI: English, Armenian, Russian. Light/dark mode. Mobile layout supported.

## Brand personality & voice

- Functional, action-oriented UI; no strong brand voice established yet.

## Visual design & UX direction

- Card-based layout for tables; full-width vertically stacked action buttons with left-aligned text (apply to similar action groups).
- Dashboard as post-login landing page; nav to Customers, Transactions, Debts, End Session.

## Decisions, constraints & rationale

- Billiard rounding rule (session amounts only; products exact; combined total never rounded again): 0–299→0, 300–699→500, 700–999→1,000, then repeating +1,000 buckets (1,000–1,299→1,000, 1,300–1,699→1,500, 1,700–1,999→2,000, etc.).
- Env config file (database URL + anon key) is required for the build; if missing, built app throws at startup → white screen. Restore it from the deployed bundle if the sandbox resets, then rebuild.
- Database functions must not have duplicate/overloaded versions (caused "could not choose the best candidate function" for `create_sale` and `finish_session`); drop superseded old-argument-count versions when deploying new ones.
- Build verification (typecheck + production build) after every change is part of the workflow; runtime render verification required too — a successful build alone isn't sufficient.
- Data safety: never delete/reset the database, drop tables, or modify historical financial records; only non-destructive changes (e.g., removing obsolete duplicate functions).
- Don't fix breakage by deleting features; fix underlying errors.

## Open questions & assumptions

- Cancel/Finish semantics: assumed to end active table sessions; exact workflow unconfirmed.
- Cash + Credit combined payment validation exists; edge cases beyond tested flows unverified.
- Full end-to-end flows (live login, session with products, Cash + Credit) still need real-browser confirmation.