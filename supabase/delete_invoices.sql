-- ============================================================================
-- AWENUE SALES OS — Clean Invoice Deletion Script
-- Invoices to delete: INV-2026-0006, INV-2026-0002, INV-2026-0001
-- ============================================================================

BEGIN;

-- 1. Clean up associated email notification logs
DELETE FROM public.email_notification_logs
WHERE related_invoice_id IN (
  SELECT id FROM public.invoices
  WHERE invoice_number IN ('INV-2026-0006', 'INV-2026-0002', 'INV-2026-0001')
);

-- 2. Clean up associated email messages if any exist
DELETE FROM public.email_messages
WHERE invoice_id IN (
  SELECT id FROM public.invoices
  WHERE invoice_number IN ('INV-2026-0006', 'INV-2026-0002', 'INV-2026-0001')
);

-- 3. Delete the invoices
-- Note: invoice_items, invoice_payments, invoice_events, and invoice_sends
-- will automatically cascade delete due to foreign key 'ON DELETE CASCADE'.
DELETE FROM public.invoices
WHERE invoice_number IN ('INV-2026-0006', 'INV-2026-0002', 'INV-2026-0001');

COMMIT;

-- Verification check:
SELECT invoice_number, status, total, bill_to_name
FROM public.invoices
WHERE invoice_number IN ('INV-2026-0006', 'INV-2026-0002', 'INV-2026-0001');
