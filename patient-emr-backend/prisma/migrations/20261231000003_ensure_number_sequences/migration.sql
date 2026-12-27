-- Prisma's schema cannot declare standalone Postgres sequences, so fresh databases created
-- from baseline.sql (or an untracked schema) do not get the counters used by patient chart
-- numbers and invoice numbers. Create them only when missing and seed from existing rows.

DO $$
DECLARE
    patient_max INTEGER;
    invoice_max INTEGER;
BEGIN
    IF to_regclass('public.patient_chart_number_seq') IS NULL THEN
        CREATE SEQUENCE "patient_chart_number_seq" START WITH 1 INCREMENT BY 1;

        SELECT COALESCE(MAX(SUBSTRING("patientId" FROM 3)::INTEGER), 0)
        INTO patient_max
        FROM "patient_profiles"
        WHERE "patientId" ~ '^P-[0-9]+$';

        IF patient_max > 0 THEN
            PERFORM setval('public.patient_chart_number_seq', patient_max, TRUE);
        END IF;
    END IF;

    IF to_regclass('public.invoice_number_seq') IS NULL THEN
        CREATE SEQUENCE invoice_number_seq START 1;

        SELECT COALESCE(MAX(SUBSTRING("invoiceNumber" FROM 5)::INTEGER), 0)
        INTO invoice_max
        FROM "invoices"
        WHERE "invoiceNumber" ~ '^INV-[0-9]+$';

        IF invoice_max > 0 THEN
            PERFORM setval('public.invoice_number_seq', invoice_max, TRUE);
        END IF;
    END IF;
END $$;
