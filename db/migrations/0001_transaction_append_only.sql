-- The transaction ledger is append-only: corrections are new rows with
-- reversal_of_id set, never edits to history. Enforce this at the database
-- level so a bug (or a future direct SQL edit) can't silently corrupt it.
CREATE OR REPLACE FUNCTION forbid_transaction_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'transaction rows are append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER transaction_no_update
  BEFORE UPDATE ON "transaction"
  FOR EACH ROW EXECUTE FUNCTION forbid_transaction_mutation();

CREATE TRIGGER transaction_no_delete
  BEFORE DELETE ON "transaction"
  FOR EACH ROW EXECUTE FUNCTION forbid_transaction_mutation();