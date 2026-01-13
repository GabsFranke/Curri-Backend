/*
  Warnings:

  - You are about to drop the `profile_about_me` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_awards` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_certifications` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_education` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_experience` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_links` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_projects` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_publications` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_skills` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_skills_summary` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `profile_volunteer_experience` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "user_content"."profile_about_me" DROP CONSTRAINT "profile_about_me_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_awards" DROP CONSTRAINT "profile_awards_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_certifications" DROP CONSTRAINT "profile_certifications_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_education" DROP CONSTRAINT "profile_education_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_experience" DROP CONSTRAINT "profile_experience_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_links" DROP CONSTRAINT "profile_links_profile_about_me_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_projects" DROP CONSTRAINT "profile_projects_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_publications" DROP CONSTRAINT "profile_publications_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_skills" DROP CONSTRAINT "profile_skills_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_skills_summary" DROP CONSTRAINT "profile_skills_summary_auth0_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."profile_volunteer_experience" DROP CONSTRAINT "profile_volunteer_experience_auth0_user_id_fkey";

-- DropTable
DROP TABLE "user_content"."profile_about_me";

-- DropTable
DROP TABLE "user_content"."profile_awards";

-- DropTable
DROP TABLE "user_content"."profile_certifications";

-- DropTable
DROP TABLE "user_content"."profile_education";

-- DropTable
DROP TABLE "user_content"."profile_experience";

-- DropTable
DROP TABLE "user_content"."profile_links";

-- DropTable
DROP TABLE "user_content"."profile_projects";

-- DropTable
DROP TABLE "user_content"."profile_publications";

-- DropTable
DROP TABLE "user_content"."profile_skills";

-- DropTable
DROP TABLE "user_content"."profile_skills_summary";

-- DropTable
DROP TABLE "user_content"."profile_volunteer_experience";
