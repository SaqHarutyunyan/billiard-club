# Project memory

## Product intent & audience

- Billiard hall management app: includes a billiard tables page tracking active tables with actions (Cancel, Finish), suggesting table/session management for staff or owners.

## Brand personality & voice

- Functional, action-oriented UI; no strong brand voice established yet.

## Visual design & UX direction

- Vite + React stack; JSX, Tailwind classes, lucide-react icons (per `.bolt/prompt` — not restated further).
- Card-based layout for tables; actions shown as full-width, vertically stacked buttons with left-aligned text (user's stated preference for stacked-over-side-by-side button layouts).
- Build verification after changes is part of the workflow.

## Decisions, constraints & rationale

- User explicitly requested vertical stacking of action buttons on the billiard tables page — apply this stacking pattern to similar action button groups going forward.
- `@/` path alias maps to `src/` (per `.bolt/prompt`).

## Open questions & assumptions

- Assuming Cancel/Finish relate to ending active table sessions; exact session workflow unknown.
- Whether other pages should adopt the stacked full-width button pattern is unconfirmed.
- No authentication requirements identified so far.