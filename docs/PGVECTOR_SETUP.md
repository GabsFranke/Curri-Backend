# pgvector Setup and Prisma Integration

This document outlines the steps taken to set up the `pgvector` extension in the PostgreSQL database and ensure its correct mapping within the Prisma schema for the TalentCV project.

## 1. Enabling pgvector Extension in PostgreSQL

The `pgvector` extension provides support for vector similarity searches within PostgreSQL. It needs to be enabled in the database.

**Method Used:**

The extension was enabled via a Prisma migration. The Prisma schema (`prisma/schema.prisma`) was updated to include `pgvector` in the `extensions` array of the `datasource` block:

```prisma
datasource db {
  provider   = "postgresql"
  url        = env("DATABASE_URL")
  schemas    = ["identity_billing", "user_content"]
  extensions = [vector] // Declares the pgvector extension
}

generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["multiSchema", "postgresqlExtensions"] // Enables extension management
}
```

This, in conjunction with `prisma migrate dev`, generated a migration that includes the following SQL command:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

This command ensures that the `vector` extension is created in the database if it doesn't already exist. This approach is preferred as it ties the extension management to the schema and migration history.

## 2. Prisma Schema Configuration for Vector Types

Vector fields in the Prisma schema need to be defined in a way that `pgvector` can correctly interpret.

**Models Affected:**
- `ChatHistory` (field: `content_embedding`)
- `CvMetadata` (field: `content_embedding`)

**Approach Chosen:**

The fields are defined using Prisma's `Unsupported` type, specifying the native PostgreSQL `vector` type with the desired dimensions (768 for this project).

Example from `prisma/schema.prisma`:

```prisma
// In model ChatHistory
content_embedding Unsupported("vector(768)")? @map("content_embedding") // pgvector type for 768 dimensions

// In model CvMetadata
content_embedding Unsupported("vector(768)")? @map("content_embedding") // pgvector type for 768 dimensions, if is_favorite is true
```

**Reasoning:**
- Using `Unsupported("vector(768)")` is the recommended way by Prisma to handle database types that are not natively built into Prisma's core types.
- This directly tells PostgreSQL to use the `vector` type with 768 dimensions, which is provided by the `pgvector` extension.
- This ensures type correctness at the database level for vector operations.

## 3. Migration Commands

The following Prisma migration command was run (after several troubleshooting steps documented in the development history) to apply these changes:

```bash
npx prisma migrate dev --name drop_and_add_vector_columns
```
*(The final successful migration was `20250523215031_pgvector`, which was applied by the command above after its SQL content was manually adjusted to drop and re-add columns to resolve casting issues.)*

The key SQL executed by the successful migration (`migrations/20250523215031_pgvector/migration.sql`) included:
```sql
CREATE EXTENSION IF NOT EXISTS vector;

-- AlterTable chat_history
ALTER TABLE "user_content"."chat_history" DROP COLUMN IF EXISTS "content_embedding";
ALTER TABLE "user_content"."chat_history" ADD COLUMN "content_embedding" vector(768);

-- AlterTable cv_metadata
ALTER TABLE "user_content"."cv_metadata" DROP COLUMN IF EXISTS "content_embedding";
ALTER TABLE "user_content"."cv_metadata" ADD COLUMN "content_embedding" vector(768);
```

This ensured the extension was active and the columns were correctly typed without data casting issues from their previous `Bytes` type.