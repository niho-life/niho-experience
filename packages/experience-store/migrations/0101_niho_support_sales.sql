BEGIN;

-- #507 (docs/experience-sales-plans.md): the new "NIHOサポート 15%". NIHO Travel's operating company is the seller and the guest pays on the
-- platform account (the PLATFORM charge MANAGED_20 and 代理受領 use). It gets its own plan value, so no old row, query or snapshot can be read as
-- it: MANAGED_20 (NIHO sells at 20%), SUPPORTED_15 + PLATFORM (代理受領: the host sells) and SUPPORTED_15 + CONNECT_DIRECT (the old Direct 15%)
-- are unchanged. Nothing is rewritten: the revisions stay immutable, only what a new row may be is widened.

ALTER TABLE experience_product_sales_plan_versions
  DROP CONSTRAINT IF EXISTS experience_product_sales_plan_versions_plan_check,
  ADD CONSTRAINT experience_product_sales_plan_versions_plan_check
    CHECK (plan IN ('MANAGED_20','SUPPORTED_15','INDEPENDENT_10','NIHO_SUPPORT_15'));

-- Who the seller is stays computed from the plan (0096). NIHO sells under MANAGED_20 and now NIHO_SUPPORT_15. A generated column's expression
-- cannot be changed in place before PostgreSQL 17, so it is recreated; existing rows are recomputed to the same values (no row trigger runs).
ALTER TABLE experience_product_sales_plan_versions
  DROP COLUMN seller_party,
  ADD COLUMN seller_party text GENERATED ALWAYS AS (
    CASE WHEN plan IN ('MANAGED_20','NIHO_SUPPORT_15') THEN 'NIHO' ELSE 'PROVIDER' END
  ) STORED;

ALTER TABLE experience_product_sales_plan_versions
  DROP CONSTRAINT experience_product_sales_plan_versions_terms_check,
  ADD CONSTRAINT experience_product_sales_plan_versions_terms_check CHECK (
    (plan='MANAGED_20' AND charge_mode='PLATFORM' AND fee_basis_points=2000
      AND ((payment_due_days IS NOT NULL) <> (payment_due_policy IS NOT NULL))
      AND pilot_approved AND activated_by_admin_niho_user_id IS NOT NULL
      AND payout_delay_days IS NULL AND receiving_agent_name IS NULL)
    OR
    (plan='SUPPORTED_15' AND charge_mode='CONNECT_DIRECT' AND fee_basis_points=1500
      AND payment_due_days IS NULL AND payment_due_policy IS NULL AND NOT pilot_approved
      AND payout_delay_days IS NULL AND receiving_agent_name IS NULL)
    OR
    (plan='INDEPENDENT_10' AND charge_mode='CONNECT_DIRECT' AND fee_basis_points=1000
      AND payment_due_days IS NULL AND payment_due_policy IS NULL AND NOT pilot_approved
      AND payout_delay_days IS NULL AND receiving_agent_name IS NULL)
    OR
    (plan='SUPPORTED_15' AND charge_mode='PLATFORM' AND fee_basis_points=1500
      AND payment_due_days IS NULL AND payment_due_policy IS NULL AND NOT pilot_approved
      AND activated_by_admin_niho_user_id IS NULL AND agreement_confirmation_method='OWNER_WEB'
      AND payout_delay_days IS NOT NULL AND payout_delay_days BETWEEN 1 AND 30 AND receiving_agent_name IS NOT NULL
      AND seller_niho_account_ref ~ '^agt_[0-9a-f]{32}$')
    OR
    -- NIHOサポート 15%: NIHO is the seller (its own seller reference, never an `agt_` host reference), the host's OWNER agrees on the web, an
    -- Admin does not activate it (no pilot), there is no payout delay (the host is paid monthly, a separate ledger) and no receiving agent.
    (plan='NIHO_SUPPORT_15' AND charge_mode='PLATFORM' AND fee_basis_points=1500
      AND payment_due_days IS NULL AND payment_due_policy IS NULL AND NOT pilot_approved
      AND activated_by_admin_niho_user_id IS NULL AND agreement_confirmation_method='OWNER_WEB'
      AND payout_delay_days IS NULL AND receiving_agent_name IS NULL
      AND seller_niho_account_ref !~ '^agt_')
  );

COMMIT;
