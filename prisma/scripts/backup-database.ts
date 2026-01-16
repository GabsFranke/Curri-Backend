/**
 * Database Backup Script
 * 
 * Creates a backup of the database before running migrations.
 * 
 * Usage:
 *   npm run backup:db
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

const execAsync = promisify(exec);

async function main() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(__dirname, '..', 'backups');
  const backupFile = path.join(backupDir, `backup-${timestamp}.sql`);

  // Create backups directory if it doesn't exist
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  console.log('Creating database backup...');
  console.log(`Backup file: ${backupFile}`);

  try {
    // Get database URL from environment
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DATABASE_URL environment variable not set');
    }

    // Parse database URL
    const url = new URL(databaseUrl);
    const host = url.hostname;
    const port = url.port || '5432';
    const database = url.pathname.slice(1);
    const username = url.username;
    const password = url.password;

    // Set PGPASSWORD environment variable for pg_dump
    process.env.PGPASSWORD = password;

    // Run pg_dump
    const command = `pg_dump -h ${host} -p ${port} -U ${username} -d ${database} -F p -f "${backupFile}"`;
    
    await execAsync(command);

    console.log('✓ Backup created successfully');
    console.log(`Backup location: ${backupFile}`);
    
    // Get backup file size
    const stats = fs.statSync(backupFile);
    const fileSizeInMB = stats.size / (1024 * 1024);
    console.log(`Backup size: ${fileSizeInMB.toFixed(2)} MB`);

  } catch (error) {
    console.error('✗ Backup failed:', error.message);
    process.exit(1);
  }
}

main();
