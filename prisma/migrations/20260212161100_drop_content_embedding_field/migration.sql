/*
  Warnings:

  - You are about to drop the column `content_embedding` on the `profile_item_versions` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "user_content"."profile_item_versions" DROP COLUMN "content_embedding";
