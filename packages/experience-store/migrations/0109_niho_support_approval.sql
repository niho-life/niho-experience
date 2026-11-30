BEGIN;

-- The acceptance policy remains part of each immutable sales-plan revision.
-- NIHO's 20% managed plan and the newer NIHO support plan may both use the
-- office approval lifecycle; all other plan shapes remain instant-only.
ALTER TABLE experience_product_sales_plan_versions
  DROP CONSTRAINT experience_sales_plan_managed_approval_check,
  ADD CONSTRAINT experience_sales_plan_managed_approval_check
    CHECK (acceptance_mode <> 'APPROVAL' OR plan IN ('MANAGED_20','NIHO_SUPPORT_15'));

COMMIT;
