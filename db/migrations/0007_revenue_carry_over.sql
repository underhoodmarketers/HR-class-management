-- Marks manual revenue entries that were paid in an earlier year (the
-- January 2026 "Carry over" entries for 2025 packages). Finances lists them
-- but doesn't count them as that year's income. "Carry over from ACE"
-- entries were a studio move, not a year carry-over, and are left alone.
ALTER TABLE location_revenue_history ADD COLUMN IF NOT EXISTS is_carry_over boolean NOT NULL DEFAULT false;
UPDATE location_revenue_history
SET is_carry_over = true
WHERE comment ILIKE '%carry over%' AND comment NOT ILIKE '%carry over from%';
