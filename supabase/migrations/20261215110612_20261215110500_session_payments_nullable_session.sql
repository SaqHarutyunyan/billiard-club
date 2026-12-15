/*
# Allow session_payments rows without a linked session

1. Summary
- Split-between-players can now also be used on the New Sale page for cart-only
  sales (products, no billiard session). Those payments have no session to link,
  so `session_payments.session_id` must become nullable.
- No data is changed or removed: the column keeps its values and foreign key
  (ON DELETE CASCADE). Only the NOT NULL requirement is relaxed.
*/

ALTER TABLE session_payments ALTER COLUMN session_id DROP NOT NULL;
