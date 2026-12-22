-- Short, sequential chart IDs: P-0001, P-0002, ...
-- Existing rows get a temporary value first so the unique index never clashes during renumbering.
UPDATE "patient_profiles" SET "patientId" = 'renumber-' || "id";

WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id") AS rn
  FROM "patient_profiles"
)
UPDATE "patient_profiles" pp
SET "patientId" = 'P-' || LPAD(numbered.rn::text, 4, '0')
FROM numbered
WHERE pp."id" = numbered."id";

-- Atomic counter for new patients (survives concurrent registrations).
CREATE SEQUENCE "patient_chart_number_seq" START WITH 1 INCREMENT BY 1;

SELECT setval(
  '"patient_chart_number_seq"',
  GREATEST((SELECT COUNT(*) FROM "patient_profiles"), 1),
  (SELECT COUNT(*) > 0 FROM "patient_profiles")
);
