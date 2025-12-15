/**
 * Reset and Seed Templates - Complete Workflow
 * 
 * This script orchestrates the complete template reset and seeding process:
 * 1. Backup database
 * 2. Delete all existing templates
 * 3. Seed templates from seed_data
 * 4. Generate thumbnails for all templates
 * 
 * Usage:
 *   npm run reset:templates -- --skip-backup    # Skip database backup
 *   npm run reset:templates -- --skip-thumbnails # Skip thumbnail generation
 *   npm run reset:templates                      # Full process
 */

import { execSync } from 'child_process';
import * as path from 'path';

interface Options {
  skipBackup: boolean;
  skipThumbnails: boolean;
}

function parseArgs(): Options {
  const args = process.argv.slice(2);
  return {
    skipBackup: args.includes('--skip-backup'),
    skipThumbnails: args.includes('--skip-thumbnails'),
  };
}

function runCommand(command: string, description: string): boolean {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`${description}`);
  console.log(`${'='.repeat(60)}\n`);
  
  try {
    execSync(command, { 
      stdio: 'inherit',
      cwd: path.join(__dirname, '..', '..'),
    });
    console.log(`\n✅ ${description} completed successfully\n`);
    return true;
  } catch (error) {
    console.error(`\n❌ ${description} failed\n`);
    return false;
  }
}

async function main() {
  const options = parseArgs();
  
  console.log('\n');
  console.log('╔' + '═'.repeat(58) + '╗');
  console.log('║' + ' '.repeat(58) + '║');
  console.log('║' + '  Template Reset and Seed - Complete Workflow'.padEnd(58) + '║');
  console.log('║' + ' '.repeat(58) + '║');
  console.log('╚' + '═'.repeat(58) + '╝');
  console.log('\n');
  
  console.log('This script will:');
  if (!options.skipBackup) {
    console.log('  1. ✅ Backup database');
  } else {
    console.log('  1. ⏭️  Skip database backup');
  }
  console.log('  2. 🗑️  Delete all existing templates');
  console.log('  3. 🌱 Seed templates from seed_data');
  if (!options.skipThumbnails) {
    console.log('  4. 🖼️  Generate thumbnails for all templates');
  } else {
    console.log('  4. ⏭️  Skip thumbnail generation');
  }
  console.log('\n');
  
  // Wait 3 seconds to allow user to cancel
  console.log('Starting in 3 seconds... (Press Ctrl+C to cancel)');
  await new Promise(resolve => setTimeout(resolve, 3000));
  
  let success = true;
  
  // Step 1: Backup database
  if (!options.skipBackup) {
    success = runCommand(
      'npm run backup:db',
      'Step 1/4: Backing up database'
    );
    if (!success) {
      console.error('\n⚠️  Backup failed. Aborting to prevent data loss.\n');
      process.exit(1);
    }
  } else {
    console.log('\n⏭️  Skipping database backup (--skip-backup flag)\n');
  }
  
  // Step 2: Delete all templates
  success = runCommand(
    'npm run delete:all:templates',
    'Step 2/4: Deleting all existing templates'
  );
  if (!success) {
    console.error('\n⚠️  Failed to delete templates. Check the error above.\n');
    process.exit(1);
  }
  
  // Step 3: Seed templates
  success = runCommand(
    'npm run seed',
    'Step 3/4: Seeding templates from seed_data'
  );
  if (!success) {
    console.error('\n⚠️  Failed to seed templates. Check the error above.\n');
    process.exit(1);
  }
  
  // Step 4: Generate thumbnails
  if (!options.skipThumbnails) {
    success = runCommand(
      'npm run generate:thumbnails',
      'Step 4/4: Generating thumbnails for all templates'
    );
    if (!success) {
      console.warn('\n⚠️  Thumbnail generation failed, but templates are seeded.\n');
      console.warn('You can manually run: npm run generate:thumbnails\n');
    }
  } else {
    console.log('\n⏭️  Skipping thumbnail generation (--skip-thumbnails flag)\n');
    console.log('To generate thumbnails later, run: npm run generate:thumbnails\n');
  }
  
  // Final summary
  console.log('\n');
  console.log('╔' + '═'.repeat(58) + '╗');
  console.log('║' + ' '.repeat(58) + '║');
  console.log('║' + '  ✅ Template Reset and Seed Complete!'.padEnd(58) + '║');
  console.log('║' + ' '.repeat(58) + '║');
  console.log('╚' + '═'.repeat(58) + '╝');
  console.log('\n');
  
  console.log('Next steps:');
  console.log('  1. Restart your backend server if it\'s running');
  console.log('  2. Test template preview in the frontend');
  console.log('  3. Verify thumbnails are displaying correctly');
  console.log('\n');
}

main().catch((error) => {
  console.error('\n❌ Fatal error:', error);
  process.exit(1);
});
