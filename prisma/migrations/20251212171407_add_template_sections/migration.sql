-- AlterTable
ALTER TABLE "user_content"."templates" ADD COLUMN     "global_css" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "layout_html" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "section_css" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "sections" JSONB NOT NULL DEFAULT '{}',
ALTER COLUMN "html_template" SET DEFAULT '';
