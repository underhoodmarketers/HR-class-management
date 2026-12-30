-- Payment choices per school: card payments become optional, and Zelle
-- becomes one of any number of manual payment methods. Additive only; the
-- existing Zelle setup is copied into the new table, and old Zelle
-- requests are labelled "Zelle". zelle_settings is left in place (unused)
-- so this can be rolled back.
ALTER TABLE studio_settings
  ADD COLUMN IF NOT EXISTS card_payments_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS card_fee_to_customer boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS payment_methods (
  id serial PRIMARY KEY,
  kind varchar(20) NOT NULL DEFAULT 'other',
  label varchar(60) NOT NULL,
  recipient varchar(200),
  instructions text,
  ask_for_reference boolean NOT NULL DEFAULT true,
  reference_label varchar(80),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO payment_methods (kind, label, recipient, instructions, ask_for_reference, reference_label, sort_order)
SELECT 'zelle', 'Zelle', recipient, instructions, true, 'Zelle confirmation number', 0
FROM zelle_settings
WHERE NOT EXISTS (SELECT 1 FROM payment_methods)
ORDER BY id LIMIT 1;

ALTER TABLE zelle_payments
  ADD COLUMN IF NOT EXISTS payment_method_id integer REFERENCES payment_methods(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS method_label varchar(60);

UPDATE zelle_payments
SET method_label = 'Zelle',
    payment_method_id = (SELECT id FROM payment_methods WHERE kind = 'zelle' ORDER BY id LIMIT 1)
WHERE method_label IS NULL;
