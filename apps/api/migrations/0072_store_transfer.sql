-- Import receipts make retries safe and prevent importing twice into a new store.
CREATE TABLE store_imports (
 store_id uuid PRIMARY KEY REFERENCES stores(id),
 request_id uuid NOT NULL UNIQUE,
 file_checksum text NOT NULL,
 source_name text NOT NULL,
 summary jsonb NOT NULL,
 number_counters jsonb NOT NULL DEFAULT '{}'::jsonb,
 imported_at timestamptz NOT NULL DEFAULT now()
);
-- A completed count may be reconstructed from a validated store file. Only
-- INSERT is exempt, only for the target store, only inside the import transaction.
-- UPDATE/DELETE history protection remains unchanged.
CREATE OR REPLACE FUNCTION protect_stock_count_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' AND current_setting('eliza.importing_store',true)=NEW.store_id::text THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND current_setting('eliza.deleting_store',true)=OLD.store_id::text THEN RETURN OLD; END IF;
 IF EXISTS(SELECT 1 FROM stock_counts WHERE id=CASE WHEN TG_OP='INSERT' THEN NEW.count_id ELSE OLD.count_id END AND status IN ('finalized','cancelled')) THEN RAISE EXCEPTION 'Completed stock count lines are immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

-- A file can come from another installation whose document sequences are ahead.
-- Retain historical numbers and allocate future numbers using a store-local floor.
-- No other store's data or global sequence is reset or advanced by the import.
CREATE FUNCTION next_store_document_number(p_store uuid,p_kind text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE sequence_name text; prefix text; width integer; candidate bigint; counters jsonb;
BEGIN
 CASE p_kind
  WHEN 'sale' THEN sequence_name:='receipt_sequence';prefix:='E-';width:=7;
  WHEN 'refund' THEN sequence_name:='refund_number_sequence';prefix:='RF-';width:=6;
  WHEN 'purchase' THEN sequence_name:='purchase_number_sequence';prefix:='PO-';width:=6;
  WHEN 'receipt' THEN sequence_name:='goods_receipt_number_sequence';prefix:='GR-';width:=6;
  ELSE RAISE EXCEPTION 'Unknown document kind';
 END CASE;
 candidate:=nextval(sequence_name::regclass);
 SELECT number_counters INTO counters FROM store_imports WHERE store_id=p_store FOR UPDATE;
 IF FOUND THEN
  candidate:=GREATEST(candidate,COALESCE((counters->>p_kind)::bigint,0)+1);
  UPDATE store_imports SET number_counters=jsonb_set(number_counters,ARRAY[p_kind],to_jsonb(candidate::text)) WHERE store_id=p_store;
 END IF;
 RETURN prefix || lpad(candidate::text,GREATEST(width,length(candidate::text)),'0');
END $$;
