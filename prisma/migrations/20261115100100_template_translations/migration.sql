-- Seeded templates' description and sample persona in other locales, and their preview images per locale.
ALTER TABLE "user_content"."templates" ADD COLUMN "description_translations" JSONB;
ALTER TABLE "user_content"."templates" ADD COLUMN "sample_persona_translations" JSONB;
ALTER TABLE "user_content"."templates" ADD COLUMN "localized_previews" JSONB;
