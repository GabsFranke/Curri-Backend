/*
  Warnings:

  - You are about to drop the column `base_css` on the `templates` table. All the data in the column will be lost.
  - You are about to drop the column `html_template` on the `templates` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "user_content"."templates" DROP COLUMN "base_css",
DROP COLUMN "html_template";
