import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer loads `.env` itself. `process.env` rather than
// `env()`, so `prisma generate` (postinstall, Docker build) runs without a
// DATABASE_URL; migrate commands still need it.
config({ quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'ts-node prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
