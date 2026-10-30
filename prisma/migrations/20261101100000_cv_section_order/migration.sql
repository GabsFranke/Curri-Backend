-- The order the user put a CV's sections in (Outline tab). Sections not
-- listed follow in the template's order, so an empty list is the template's.

-- AlterTable
ALTER TABLE "user_content"."cv_metadata" ADD COLUMN     "section_order" JSONB DEFAULT '[]';
