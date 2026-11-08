# Prisma Scripts

This directory contains utility scripts for database management and migrations.

## Available Scripts

### Template Migration

**migrate-templates-to-sections.ts**
- Migrates templates from monolithic format to section-based architecture
- Usage: `npm run migrate:templates [--dry-run]`
- See [MIGRATION_GUIDE.md](./MIGRATION_GUIDE.md) for detailed instructions

### Database Backup

**backup-database.ts**
- Creates a PostgreSQL backup before running migrations
- Usage: `npm run backup:db`
- Backups are stored in `prisma/backups/`

### Template Management

**delete-template.ts**
- Deletes a specific template by ID
- Usage: `npm run delete:template`

**extract-templates.ts**
- Writes stored templates as seed folders in `prisma/seed_data/templates/<seed key or name>/` (meta.json, layout.hbs, styles.css, style-variables.json, sections/, scene.js for a 3D template, and an index.ts that loads them); an existing folder of that name is replaced
- Usage: `npm run extract:templates -- <template-id> [...]` or `npm run extract:templates -- --user <user-id>`

**delete-user-templates.ts**
- Deletes all templates for a specific user
- Usage: `npm run delete:user:templates`

**delete-all-templates.ts**
- Deletes all templates from the database
- Usage: `npm run delete:all:templates`

**delete-all-styles.ts**
- Deletes all template styles
- Usage: `npm run delete:all:styles`

### User Management

**export-users.ts**
- Counts total users or exports user data to CSV
- Usage: 
  - `npm run users:count` - Display total user count and newest 10 users
  - `npm run users:active` - Display 10 most recently active users (by chat activity)
  - `npm run users:export` - Export users to CSV with default filename
  - `npm run users:export <path>` - Export users to specific file path
- CSV includes: user ID, email, balance (total, purchased, subscription), timestamps
- Displays summary statistics (total balance, averages)

**delete-user.ts**
- Deletes a specific user by email
- Usage: `npm run delete:user <email>`

## Migration Workflow

1. **Backup Database**
   ```bash
   npm run backup:db
   ```

2. **Test Migration (Dry Run)**
   ```bash
   npm run migrate:templates -- --dry-run
   ```

3. **Run Migration**
   ```bash
   npm run migrate:templates
   ```

4. **Verify Results**
   - Test template composition endpoint
   - Generate test PDFs
   - Check frontend preview

See [MIGRATION_GUIDE.md](./MIGRATION_GUIDE.md) for complete migration instructions.
