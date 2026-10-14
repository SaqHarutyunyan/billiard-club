-- Apply missing schema changes: cancellation columns + rounding columns

ALTER TABLE billiard_sessions
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text;

ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS rounding_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rounding_increment integer NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS rounding_mode text NOT NULL DEFAULT 'nearest'
    CHECK (rounding_mode IN ('nearest', 'up', 'down'));

ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS rounding_adjustment integer NOT NULL DEFAULT 0;