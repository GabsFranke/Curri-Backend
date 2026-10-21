-- CV gallery: restore after archive, and two facets to group CVs by.
-- status_before_archive: the status an archive replaced, which restore puts
-- back (null restores to DRAFT, as for every CV archived before this).
-- seniority: from the job title (classifySeniority).
-- role_category: one of ROLE_CATEGORIES, from the cached extraction of the
-- posting a Tailor CV wrote onto the CV.
-- The application fills seniority and role_category for existing CVs at
-- startup (CvFacetBackfillService): both come from TypeScript rules.
-- AlterTable
ALTER TABLE "user_content"."cv_metadata" ADD COLUMN     "role_category" TEXT,
ADD COLUMN     "seniority" TEXT,
ADD COLUMN     "status_before_archive" "user_content"."CvStatus";
