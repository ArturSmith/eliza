-- Only an authenticated Owner deletion transaction sets this local store scope.
-- Outside that transaction all existing history protections stay in force.
-- No foreign keys, cascades, table structures or ordinary deletion rules change.
CREATE OR REPLACE FUNCTION prevent_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('eliza.deleting_store',true)=OLD.store_id::text THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'History is append-only; create a compensating record';
END $$;
CREATE OR REPLACE FUNCTION prevent_closed_shift_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('eliza.deleting_store',true)=OLD.store_id::text THEN RETURN OLD; END IF;
 IF OLD.status='closed' THEN RAISE EXCEPTION 'Closed shifts are immutable'; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Shifts cannot be deleted'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION protect_stock_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('eliza.deleting_store',true)=OLD.store_id::text THEN RETURN OLD; END IF;
 IF TG_OP='DELETE' OR OLD.status IN ('finalized','cancelled') THEN RAISE EXCEPTION 'Completed stock counts are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION protect_stock_count_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('eliza.deleting_store',true)=OLD.store_id::text THEN RETURN OLD; END IF;
 IF EXISTS(SELECT 1 FROM stock_counts WHERE id=CASE WHEN TG_OP='INSERT' THEN NEW.count_id ELSE OLD.count_id END AND status IN ('finalized','cancelled')) THEN RAISE EXCEPTION 'Completed stock count lines are immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
