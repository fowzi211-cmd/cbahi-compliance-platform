-- CreateEnum
CREATE TYPE "RecordMethod" AS ENUM ('share', 'count', 'average');

-- CreateEnum
CREATE TYPE "RecordFrequency" AS ENUM ('monthly', 'quarterly');

-- CreateEnum
CREATE TYPE "TargetDirection" AS ENUM ('at_least', 'at_most');

-- AlterTable
ALTER TABLE "score_evidence" ADD COLUMN     "record_upload_id" UUID;

-- CreateTable
CREATE TABLE "record_source" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "department_id" UUID,
    "name_ar" TEXT,
    "name_en" TEXT,
    "frequency" "RecordFrequency" NOT NULL,
    "method" "RecordMethod" NOT NULL,
    "target" DECIMAL(14,4),
    "target_direction" "TargetDirection",
    "value_column" TEXT,
    "date_column" TEXT,
    "match_values" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "record_source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_source_element" (
    "tenant_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "element_id" UUID NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_source_element_pkey" PRIMARY KEY ("source_id","element_id")
);

-- CreateTable
CREATE TABLE "record_upload" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "method" "RecordMethod" NOT NULL,
    "target" DECIMAL(14,4),
    "target_direction" "TargetDirection",
    "value" DECIMAL(14,4) NOT NULL,
    "numerator" INTEGER,
    "denominator" INTEGER NOT NULL,
    "rows_total" INTEGER NOT NULL,
    "skipped" JSONB NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "sha256" BYTEA NOT NULL,
    "storage_key" TEXT NOT NULL,
    "phi_scan" JSONB NOT NULL,
    "phi_override" BOOLEAN NOT NULL DEFAULT false,
    "uploaded_by" UUID,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "record_upload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "record_source_tenant_id_facility_id_idx" ON "record_source"("tenant_id", "facility_id");

-- CreateIndex
CREATE UNIQUE INDEX "record_source_tenant_id_id_key" ON "record_source"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "record_source_element_tenant_id_source_id_idx" ON "record_source_element"("tenant_id", "source_id");

-- CreateIndex
CREATE INDEX "record_upload_tenant_id_source_id_period_start_idx" ON "record_upload"("tenant_id", "source_id", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "record_upload_tenant_id_id_key" ON "record_upload"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "score_evidence" ADD CONSTRAINT "score_evidence_tenant_id_record_upload_id_fkey" FOREIGN KEY ("tenant_id", "record_upload_id") REFERENCES "record_upload"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_source" ADD CONSTRAINT "record_source_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_source" ADD CONSTRAINT "record_source_tenant_id_facility_id_fkey" FOREIGN KEY ("tenant_id", "facility_id") REFERENCES "facility"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_source" ADD CONSTRAINT "record_source_tenant_id_department_id_fkey" FOREIGN KEY ("tenant_id", "department_id") REFERENCES "department"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_source_element" ADD CONSTRAINT "record_source_element_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_source_element" ADD CONSTRAINT "record_source_element_tenant_id_source_id_fkey" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "record_source"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_source_element" ADD CONSTRAINT "record_source_element_element_id_fkey" FOREIGN KEY ("element_id") REFERENCES "element"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_upload" ADD CONSTRAINT "record_upload_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_upload" ADD CONSTRAINT "record_upload_tenant_id_source_id_fkey" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "record_source"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written: tenant isolation and integrity rules for record sources.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['record_source', 'record_source_element', 'record_upload'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) '
      'WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END
$$;

ALTER TABLE "record_source" ADD CONSTRAINT "record_source_named" CHECK (
  length(btrim(coalesce("name_ar", ''))) > 0 OR length(btrim(coalesce("name_en", ''))) > 0);

-- A target has a direction, and a share's target is a fraction.
ALTER TABLE "record_source" ADD CONSTRAINT "record_source_target" CHECK (
  ("target" IS NULL) = ("target_direction" IS NULL) AND
  ("method" <> 'share' OR "target" IS NULL OR "target" BETWEEN 0 AND 1));

ALTER TABLE "record_upload" ADD CONSTRAINT "record_upload_figures" CHECK (
  "period_end" >= "period_start" AND "denominator" > 0 AND "rows_total" >= "denominator" AND
  ("numerator" IS NULL) = ("method" = 'average') AND
  ("numerator" IS NULL OR "numerator" BETWEEN 0 AND "denominator") AND
  ("method" <> 'share' OR "value" BETWEEN 0 AND 1) AND
  ("target" IS NULL) = ("target_direction" IS NULL) AND
  "bytes" > 0 AND octet_length("sha256") = 32);

-- An upload is the record of what a period showed and what a score may have cited: it is
-- never changed or deleted. A correction is a newer upload for the same period.
CREATE FUNCTION record_upload_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'record uploads cannot be changed or deleted' USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER record_upload_immutable BEFORE UPDATE OR DELETE ON "record_upload"
  FOR EACH ROW EXECUTE FUNCTION record_upload_immutable();

-- Evidence from a record source is a figure, shown from the upload itself, so it needs no
-- note; only `kpi` evidence may point at one.
ALTER TABLE "score_evidence" DROP CONSTRAINT "score_evidence_has_content";
ALTER TABLE "score_evidence" ADD CONSTRAINT "score_evidence_has_content"
  CHECK (
    CASE WHEN "kind" = 'document' THEN "url" IS NOT NULL OR "document_version_id" IS NOT NULL
         WHEN "record_upload_id" IS NOT NULL THEN true
         ELSE length(btrim(coalesce("note", ''))) > 0 END
  );
ALTER TABLE "score_evidence" ADD CONSTRAINT "score_evidence_record_is_kpi"
  CHECK ("record_upload_id" IS NULL OR "kind" = 'kpi');
