-- Record sources, batch 2: paper logs and the platform's own template (ARCHITECTURE §3.4).

-- CreateEnum
CREATE TYPE "RecordInput" AS ENUM ('file', 'paper');

-- CreateEnum
CREATE TYPE "RecordEntry" AS ENUM ('file', 'photo', 'manual');

-- AlterTable
ALTER TABLE "record_source" ADD COLUMN     "input" "RecordInput" NOT NULL DEFAULT 'file',
ADD COLUMN     "value_options" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "record_upload" ADD COLUMN     "entry" "RecordEntry" NOT NULL DEFAULT 'file',
ALTER COLUMN "file_name" DROP NOT NULL,
ALTER COLUMN "content_type" DROP NOT NULL,
ALTER COLUMN "bytes" DROP NOT NULL,
ALTER COLUMN "sha256" DROP NOT NULL,
ALTER COLUMN "storage_key" DROP NOT NULL,
ALTER COLUMN "phi_scan" DROP NOT NULL;

-- The figures rule as before, except that a figure typed in by hand has no file. A file
-- (an export or a photo of the page) carries all of its columns; a manual figure none.
-- rows_total stays at least the denominator: for a paper log it is the rows counted.
ALTER TABLE "record_upload" DROP CONSTRAINT "record_upload_figures";
ALTER TABLE "record_upload" ADD CONSTRAINT "record_upload_figures" CHECK (
  "period_end" >= "period_start" AND "denominator" > 0 AND "rows_total" >= "denominator" AND
  ("numerator" IS NULL) = ("method" = 'average') AND
  ("numerator" IS NULL OR "numerator" BETWEEN 0 AND "denominator") AND
  ("method" <> 'share' OR "value" BETWEEN 0 AND 1) AND
  ("target" IS NULL) = ("target_direction" IS NULL));
ALTER TABLE "record_upload" ADD CONSTRAINT "record_upload_file" CHECK (
  CASE WHEN "entry" = 'manual' THEN
         "file_name" IS NULL AND "content_type" IS NULL AND "bytes" IS NULL AND
         "sha256" IS NULL AND "storage_key" IS NULL AND "phi_scan" IS NULL
       ELSE
         "file_name" IS NOT NULL AND "content_type" IS NOT NULL AND "bytes" > 0 AND
         octet_length("sha256") = 32 AND "storage_key" IS NOT NULL AND "phi_scan" IS NOT NULL
  END);

-- A photo is an image of the page; an export is a spreadsheet.
ALTER TABLE "record_upload" ADD CONSTRAINT "record_upload_content_type" CHECK (
  "content_type" IS NULL OR
  ("entry" = 'photo') = ("content_type" IN ('image/png', 'image/jpeg')));

-- A template's drop-down lists at most 30 entries, as the mapping does.
ALTER TABLE "record_source" ADD CONSTRAINT "record_source_value_options" CHECK (
  cardinality("value_options") <= 30);
