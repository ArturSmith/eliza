-- Cash payouts are opt-in, per manager-approved product/supplier shortcut.
ALTER TABLE quick_receipt_shortcuts ADD COLUMN allow_cash_payment boolean NOT NULL DEFAULT false;
ALTER TABLE cash_movements ADD COLUMN purchase_id uuid;
ALTER TABLE cash_movements ADD CONSTRAINT cash_purchase_store FOREIGN KEY(purchase_id,store_id) REFERENCES purchases(id,store_id);
CREATE UNIQUE INDEX cash_purchase_once ON cash_movements(purchase_id) WHERE purchase_id IS NOT NULL;
ALTER TABLE cash_movements ADD CONSTRAINT cash_purchase_out CHECK(purchase_id IS NULL OR (kind='out' AND amount<0 AND sale_id IS NULL));
