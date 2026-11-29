-- ============================================================================
-- AWENUE SALES OS — Clean Invoice Deletion Script
-- Invoices to delete: INV-2026-0006, INV-2026-0002, INV-2026-0001
-- ============================================================================

-- Delete directly from public.invoices.
-- invoice_items, invoice_payments, invoice_events, and invoice_sends
-- will automatically cascade delete.
DELETE FROM public.invoices
WHERE invoice_number IN ('INV-2026-0006', 'INV-2026-0002', 'INV-2026-0001');

-- Verification check:
SELECT invoice_number, status, total, bill_to_name
FROM public.invoices
WHERE invoice_number IN ('INV-2026-0006', 'INV-2026-0002', 'INV-2026-0001');
