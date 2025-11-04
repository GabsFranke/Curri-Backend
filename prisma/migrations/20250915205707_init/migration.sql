-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "identity_billing";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "user_content";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "identity_billing"."SubscriptionStatus" AS ENUM ('ACTIVE', 'CANCELED', 'TRIALING', 'PASTDUE', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "identity_billing"."SubscriptionTier" AS ENUM ('FREE', 'BASIC', 'STANDARD', 'PREMIUM');

-- CreateEnum
CREATE TYPE "identity_billing"."UsageActionType" AS ENUM ('FAST_INTERACTION_CREDITS', 'QUALITY_INTERACTION_CREDITS', 'PDF_GENERATION');

-- CreateEnum
CREATE TYPE "user_content"."ChatRole" AS ENUM ('USER', 'AGENT', 'SYSTEM', 'TOOL_CALL', 'TOOL_RESULT', 'ERROR');

-- CreateEnum
CREATE TYPE "user_content"."CvStatus" AS ENUM ('DRAFT', 'PREVIEW_READY', 'FINALIZED', 'ARCHIVED', 'ERROR');

-- CreateEnum
CREATE TYPE "identity_billing"."ProcessedEventStatus" AS ENUM ('PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "identity_billing"."app_users" (
    "auth0_user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "paddle_customer_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_users_pkey" PRIMARY KEY ("auth0_user_id")
);

-- CreateTable
CREATE TABLE "identity_billing"."subscriptions" (
    "paddle_subscription_id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "paddle_plan_id" TEXT NOT NULL,
    "status" "identity_billing"."SubscriptionStatus" NOT NULL,
    "tier" "identity_billing"."SubscriptionTier" NOT NULL,
    "current_period_start" TIMESTAMP(3) NOT NULL,
    "current_period_end" TIMESTAMP(3) NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "canceled_at" TIMESTAMP(3),
    "trial_ends_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("paddle_subscription_id")
);

-- CreateTable
CREATE TABLE "identity_billing"."usage_counters" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "action_type" "identity_billing"."UsageActionType" NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "period_identifier" TEXT NOT NULL,
    "last_incremented_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_counters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_billing"."processed_paddle_events" (
    "event_id" TEXT NOT NULL,
    "status" "identity_billing"."ProcessedEventStatus" NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "processed_paddle_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_about_me" (
    "auth0_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "lastName" TEXT NOT NULL DEFAULT '',
    "location" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_about_me_pkey" PRIMARY KEY ("auth0_user_id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_experience" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "job_title" TEXT NOT NULL,
    "company_name" TEXT NOT NULL,
    "location" TEXT,
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_experience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_education" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "institution_name" TEXT NOT NULL,
    "degree_name" TEXT,
    "field_of_study" TEXT,
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_education_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_projects" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "project_name" TEXT NOT NULL,
    "role" TEXT,
    "project_url" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_skills_summary" (
    "auth0_user_id" TEXT NOT NULL,
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_skills_summary_pkey" PRIMARY KEY ("auth0_user_id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_skills" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "skill_name" TEXT NOT NULL,
    "category" TEXT,
    "proficiency" TEXT,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_certifications" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "issuing_organization" TEXT NOT NULL,
    "issue_date" TIMESTAMP(3),
    "expiration_date" TIMESTAMP(3),
    "credential_id" TEXT,
    "credential_url" TEXT,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_certifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_awards" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "awarder" TEXT,
    "date" TIMESTAMP(3),
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_awards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_publications" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publisher" TEXT,
    "publication_date" TIMESTAMP(3),
    "url" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_volunteer_experience" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "organization" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "cause" TEXT,
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "description" TEXT,
    "metadata" JSONB,
    "highlights" TEXT[],
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profile_volunteer_experience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_links" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "profile_about_me_auth0_user_id" TEXT NOT NULL,

    CONSTRAINT "profile_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."chat_history" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "role" "user_content"."ChatRole" NOT NULL,
    "content" TEXT NOT NULL,
    "content_embedding" vector(768),
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "agent_type" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."TemplateStyle" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TemplateStyle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."template_style_relations" (
    "template_id" TEXT NOT NULL,
    "style_id" TEXT NOT NULL,

    CONSTRAINT "template_style_relations_pkey" PRIMARY KEY ("template_id","style_id")
);

-- CreateTable
CREATE TABLE "user_content"."templates" (
    "id" TEXT NOT NULL,
    "seed_key" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "auth0_user_id" TEXT,
    "style_variables" JSONB NOT NULL DEFAULT '{}',
    "base_css" TEXT NOT NULL DEFAULT '',
    "html_template" TEXT NOT NULL,
    "preview_image_url" TEXT,
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."chat_sessions" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "title" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "graph_state_thread_id" TEXT,
    "graph_state_auth0_user_id" TEXT,

    CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."cv_metadata" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "cv_name" TEXT,
    "chat_session_id" TEXT,
    "status" "user_content"."CvStatus" NOT NULL,
    "template_id" TEXT NOT NULL,
    "job_description_context" TEXT,
    "preview_content" JSONB,
    "content_embedding" vector(768),
    "pdf_storage_location_key" TEXT,
    "is_favorite" BOOLEAN NOT NULL DEFAULT false,
    "style_overrides" JSONB DEFAULT '{}',
    "section_visibility" JSONB DEFAULT '{}',
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cv_metadata_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."graph_states" (
    "thread_id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "graph_states_pkey" PRIMARY KEY ("thread_id","auth0_user_id")
);

-- CreateTable
CREATE TABLE "user_content"."agent_tasks" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "app_users_email_key" ON "identity_billing"."app_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "app_users_paddle_customer_id_key" ON "identity_billing"."app_users"("paddle_customer_id");

-- CreateIndex
CREATE INDEX "subscriptions_auth0_user_id_idx" ON "identity_billing"."subscriptions"("auth0_user_id");

-- CreateIndex
CREATE INDEX "usage_counters_auth0_user_id_idx" ON "identity_billing"."usage_counters"("auth0_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_counters_auth0_user_id_action_type_period_identifier_key" ON "identity_billing"."usage_counters"("auth0_user_id", "action_type", "period_identifier");

-- CreateIndex
CREATE INDEX "profile_experience_auth0_user_id_idx" ON "user_content"."profile_experience"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_education_auth0_user_id_idx" ON "user_content"."profile_education"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_projects_auth0_user_id_idx" ON "user_content"."profile_projects"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_skills_auth0_user_id_idx" ON "user_content"."profile_skills"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_certifications_auth0_user_id_idx" ON "user_content"."profile_certifications"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_awards_auth0_user_id_idx" ON "user_content"."profile_awards"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_publications_auth0_user_id_idx" ON "user_content"."profile_publications"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_volunteer_experience_auth0_user_id_idx" ON "user_content"."profile_volunteer_experience"("auth0_user_id");

-- CreateIndex
CREATE INDEX "profile_links_profile_about_me_auth0_user_id_idx" ON "user_content"."profile_links"("profile_about_me_auth0_user_id");

-- CreateIndex
CREATE INDEX "chat_history_auth0_user_id_idx" ON "user_content"."chat_history"("auth0_user_id");

-- CreateIndex
CREATE INDEX "chat_history_session_id_idx" ON "user_content"."chat_history"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "TemplateStyle_name_key" ON "user_content"."TemplateStyle"("name");

-- CreateIndex
CREATE UNIQUE INDEX "templates_seed_key_key" ON "user_content"."templates"("seed_key");

-- CreateIndex
CREATE INDEX "chat_sessions_auth0_user_id_idx" ON "user_content"."chat_sessions"("auth0_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_sessions_graph_state_thread_id_graph_state_auth0_user__key" ON "user_content"."chat_sessions"("graph_state_thread_id", "graph_state_auth0_user_id");

-- CreateIndex
CREATE INDEX "cv_metadata_auth0_user_id_idx" ON "user_content"."cv_metadata"("auth0_user_id");

-- CreateIndex
CREATE INDEX "cv_metadata_template_id_idx" ON "user_content"."cv_metadata"("template_id");

-- CreateIndex
CREATE INDEX "cv_metadata_chat_session_id_idx" ON "user_content"."cv_metadata"("chat_session_id");

-- CreateIndex
CREATE INDEX "agent_tasks_auth0_user_id_idx" ON "user_content"."agent_tasks"("auth0_user_id");

-- CreateIndex
CREATE INDEX "agent_tasks_session_id_idx" ON "user_content"."agent_tasks"("session_id");

-- AddForeignKey
ALTER TABLE "identity_billing"."subscriptions" ADD CONSTRAINT "subscriptions_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_billing"."usage_counters" ADD CONSTRAINT "usage_counters_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_about_me" ADD CONSTRAINT "profile_about_me_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_experience" ADD CONSTRAINT "profile_experience_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_education" ADD CONSTRAINT "profile_education_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_projects" ADD CONSTRAINT "profile_projects_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_skills_summary" ADD CONSTRAINT "profile_skills_summary_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_skills" ADD CONSTRAINT "profile_skills_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_certifications" ADD CONSTRAINT "profile_certifications_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_awards" ADD CONSTRAINT "profile_awards_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_publications" ADD CONSTRAINT "profile_publications_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_volunteer_experience" ADD CONSTRAINT "profile_volunteer_experience_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_links" ADD CONSTRAINT "profile_links_profile_about_me_auth0_user_id_fkey" FOREIGN KEY ("profile_about_me_auth0_user_id") REFERENCES "user_content"."profile_about_me"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."chat_history" ADD CONSTRAINT "chat_history_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."chat_history" ADD CONSTRAINT "chat_history_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "user_content"."chat_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."template_style_relations" ADD CONSTRAINT "template_style_relations_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "user_content"."templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."template_style_relations" ADD CONSTRAINT "template_style_relations_style_id_fkey" FOREIGN KEY ("style_id") REFERENCES "user_content"."TemplateStyle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."templates" ADD CONSTRAINT "templates_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."chat_sessions" ADD CONSTRAINT "chat_sessions_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."chat_sessions" ADD CONSTRAINT "chat_sessions_graph_state_thread_id_graph_state_auth0_user_fkey" FOREIGN KEY ("graph_state_thread_id", "graph_state_auth0_user_id") REFERENCES "user_content"."graph_states"("thread_id", "auth0_user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."cv_metadata" ADD CONSTRAINT "cv_metadata_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."cv_metadata" ADD CONSTRAINT "cv_metadata_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "user_content"."templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."cv_metadata" ADD CONSTRAINT "cv_metadata_chat_session_id_fkey" FOREIGN KEY ("chat_session_id") REFERENCES "user_content"."chat_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."agent_tasks" ADD CONSTRAINT "agent_tasks_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."agent_tasks" ADD CONSTRAINT "agent_tasks_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "user_content"."chat_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
