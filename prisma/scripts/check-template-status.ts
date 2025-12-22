/**
 * Check Template Status
 * 
 * This script checks the current state of templates in the database
 * and seed files to help diagnose issues.
 * 
 * Usage:
 *   npm run check:templates
 */

import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

const prisma = new PrismaClient();

interface TemplateStatus {
  id: string;
  name: string;
  hasOldFormat: boolean;
  hasNewFormat: boolean;
  layoutLength: number;
  sectionCount: number;
  hasThumbnail: boolean;
}

async function checkDatabaseTemplates(): Promise<TemplateStatus[]> {
  const templates = await prisma.template.findMany({
    select: {
      id: true,
      name: true,
      html_template: true,
      base_css: true,
      layout_html: true,
      sections: true,
      global_css: true,
      section_css: true,
      preview_image_url: true,
    },
  });

  return templates.map((t) => {
    const sections = t.sections as Record<string, string> || {};
    
    return {
      id: t.id,
      name: t.name,
      hasOldFormat: (t.html_template?.length || 0) > 0 && (t.base_css?.length || 0) > 0,
      hasNewFormat: (t.layout_html?.length || 0) > 0,
      layoutLength: t.layout_html?.length || 0,
      sectionCount: Object.keys(sections).length,
      hasThumbnail: !!t.preview_image_url,
    };
  });
}

function checkSeedFiles(): { total: number; migrated: number; needsMigration: number } {
  const templatesDir = path.join(__dirname, '..', 'seed_data', 'templates');
  
  if (!fs.existsSync(templatesDir)) {
    return { total: 0, migrated: 0, needsMigration: 0 };
  }

  const templateDirs = fs
    .readdirSync(templatesDir, { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory());

  let migrated = 0;
  let needsMigration = 0;

  for (const dir of templateDirs) {
    const indexPath = path.join(templatesDir, dir.name, 'index.ts');
    
    if (!fs.existsSync(indexPath)) continue;

    const content = fs.readFileSync(indexPath, 'utf-8');
    
    if (content.includes('layout_html:') && content.includes('sections:')) {
      migrated++;
    } else if (content.includes('html_template:') && content.includes('base_css:')) {
      needsMigration++;
    }
  }

  return {
    total: templateDirs.length,
    migrated,
    needsMigration,
  };
}

async function main() {
  console.log('\n');
  console.log('╔' + '═'.repeat(58) + '╗');
  console.log('║' + ' '.repeat(58) + '║');
  console.log('║' + '  Template Status Check'.padEnd(58) + '║');
  console.log('║' + ' '.repeat(58) + '║');
  console.log('╚' + '═'.repeat(58) + '╝');
  console.log('\n');

  // Check database templates
  console.log('📊 Database Templates\n');
  
  const dbTemplates = await checkDatabaseTemplates();
  
  const oldFormatCount = dbTemplates.filter(t => t.hasOldFormat && !t.hasNewFormat).length;
  const newFormatCount = dbTemplates.filter(t => t.hasNewFormat).length;
  const mixedFormatCount = dbTemplates.filter(t => t.hasOldFormat && t.hasNewFormat).length;
  const withThumbnails = dbTemplates.filter(t => t.hasThumbnail).length;
  
  if (dbTemplates.length === 0) {
    console.log('   ⚠️  No templates found in database\n');
  } else {
    console.log(`   Total templates: ${dbTemplates.length}`);
    console.log(`   ✅ New format (layout_html + sections): ${newFormatCount}`);
    console.log(`   ⚠️  Old format only (html_template + base_css): ${oldFormatCount}`);
    console.log(`   🔄 Mixed format (both): ${mixedFormatCount}`);
    console.log(`   🖼️  With thumbnails: ${withThumbnails}`);
    console.log('\n');
    
    if (oldFormatCount > 0) {
      console.log('   ⚠️  WARNING: Some templates use old format only!');
      console.log('   This is why your frontend shows blank templates.\n');
      console.log('   Templates using old format:');
      dbTemplates
        .filter(t => t.hasOldFormat && !t.hasNewFormat)
        .forEach(t => {
          console.log(`      - ${t.name} (${t.id})`);
        });
      console.log('\n');
    }
    
    if (newFormatCount > 0) {
      console.log('   ✅ Templates with new format:');
      dbTemplates
        .filter(t => t.hasNewFormat)
        .slice(0, 5)
        .forEach(t => {
          console.log(`      - ${t.name}: ${t.sectionCount} sections, ${t.layoutLength} chars layout`);
        });
      if (newFormatCount > 5) {
        console.log(`      ... and ${newFormatCount - 5} more`);
      }
      console.log('\n');
    }
  }

  // Check seed files
  console.log('📁 Seed Files\n');
  
  const seedStatus = checkSeedFiles();
  
  if (seedStatus.total === 0) {
    console.log('   ⚠️  No seed files found\n');
  } else {
    console.log(`   Total seed files: ${seedStatus.total}`);
    console.log(`   ✅ Migrated to new format: ${seedStatus.migrated}`);
    console.log(`   ⚠️  Need migration: ${seedStatus.needsMigration}`);
    console.log('\n');
    
    if (seedStatus.needsMigration > 0) {
      console.log('   ⚠️  Some seed files need migration!');
      console.log('   Run: npm run migrate:seed-templates\n');
    }
  }

  // Recommendations
  console.log('💡 Recommendations\n');
  
  if (dbTemplates.length === 0) {
    console.log('   1. No templates in database');
    console.log('   2. Run: npm run reset:templates\n');
  } else if (oldFormatCount > 0) {
    console.log('   1. Database has templates in old format');
    console.log('   2. This causes blank previews in frontend');
    console.log('   3. Solution: npm run reset:templates\n');
  } else if (newFormatCount === dbTemplates.length) {
    console.log('   ✅ All database templates use new format!');
    
    if (withThumbnails < dbTemplates.length) {
      console.log(`   ⚠️  ${dbTemplates.length - withThumbnails} templates missing thumbnails`);
      console.log('   Run: npm run generate:thumbnails\n');
    } else {
      console.log('   ✅ All templates have thumbnails!');
      console.log('   Everything looks good! 🎉\n');
    }
  }
  
  if (seedStatus.needsMigration > 0) {
    console.log('   ⚠️  Seed files need migration');
    console.log('   Run: npm run migrate:seed-templates\n');
  }

  console.log('═'.repeat(60));
  console.log('\n');
}

main()
  .catch((error) => {
    console.error('Error:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
