/**
 * Migration Script: Convert Templates from Monolithic to Section-Based Architecture
 * 
 * This script migrates existing templates from the old format (html_template + base_css)
 * to the new format (layout_html + sections + global_css + section_css).
 * 
 * Usage:
 *   npm run ts-node prisma/scripts/migrate-templates-to-sections.ts [--dry-run]
 * 
 * Options:
 *   --dry-run    Preview changes without applying them
 */

import { PrismaClient } from '@prisma/client';
import * as cheerio from 'cheerio';
import * as postcss from 'postcss';

const prisma = new PrismaClient();

// Section names that should be extracted
const SECTION_NAMES = [
  'header',
  'summary',
  'experience',
  'education',
  'projects',
  'skills',
  'certifications',
  'awards',
  'publications',
  'volunteer_experience',
  'languages',
];

interface MigrationResult {
  templateId: string;
  templateName: string;
  success: boolean;
  layout_html: string;
  sections: Record<string, string>;
  global_css: string;
  section_css: Record<string, string>;
  errors: string[];
  warnings: string[];
}

/**
 * Extract layout and sections from html_template
 * 
 * Finds all {{#render_section "name"}}...{{/render_section}} blocks,
 * extracts their content as sections, and replaces them with
 * {{#> section "name"}}{{/section}} placeholders.
 */
function extractLayoutAndSections(htmlTemplate: string): {
  layout_html: string;
  sections: Record<string, string>;
  warnings: string[];
} {
  const sections: Record<string, string> = {};
  const warnings: string[] = [];
  let layout_html = htmlTemplate;

  // Pattern to match {{#render_section "name"}}...{{/render_section}}
  const renderSectionPattern = /\{\{#render_section\s+"([^"]+)"\}\}([\s\S]*?)\{\{\/render_section\}\}/g;

  let match;
  const foundSections = new Set<string>();

  while ((match = renderSectionPattern.exec(htmlTemplate)) !== null) {
    const sectionName = match[1];
    const sectionContent = match[2].trim();

    // Store section content
    sections[sectionName] = sectionContent;
    foundSections.add(sectionName);

    // Replace with placeholder
    const placeholder = `{{#> section "${sectionName}"}}{{/section}}`;
    layout_html = layout_html.replace(match[0], placeholder);
  }

  // Check for missing sections
  for (const sectionName of SECTION_NAMES) {
    if (!foundSections.has(sectionName)) {
      warnings.push(`Section "${sectionName}" not found in template`);
      // Add empty placeholder for missing sections
      if (!layout_html.includes(`{{#> section "${sectionName}"}}`)) {
        // Don't add placeholder if it doesn't exist in original
        // This allows templates to omit sections intentionally
      }
    }
  }

  return { layout_html, sections, warnings };
}

/**
 * Separate CSS into global and section-specific CSS
 * 
 * Analyzes base_css to identify section-specific rules (those targeting
 * section classes) and separates them from global CSS.
 */
function separateCss(baseCss: string): {
  global_css: string;
  section_css: Record<string, string>;
  warnings: string[];
} {
  const section_css: Record<string, string> = {};
  const warnings: string[] = [];
  let global_css = baseCss;

  try {
    const root = postcss.parse(baseCss);
    const sectionRules: Map<string, postcss.Rule[]> = new Map();
    const globalRules: postcss.Rule[] = [];

    root.walkRules((rule) => {
      // Check if rule targets a section-specific class
      let matchedSection: string | null = null;

      for (const sectionName of SECTION_NAMES) {
        // Look for selectors like .section-experience, .experience-section, etc.
        const sectionPattern = new RegExp(
          `\\.(section-${sectionName}|${sectionName}-section|${sectionName})\\b`,
          'i'
        );

        if (sectionPattern.test(rule.selector)) {
          matchedSection = sectionName;
          break;
        }
      }

      if (matchedSection) {
        if (!sectionRules.has(matchedSection)) {
          sectionRules.set(matchedSection, []);
        }
        sectionRules.get(matchedSection)!.push(rule);
      } else {
        globalRules.push(rule);
      }
    });

    // Build section CSS strings
    for (const [sectionName, rules] of sectionRules.entries()) {
      const sectionRoot = postcss.root();
      rules.forEach((rule) => {
        sectionRoot.append(rule.clone());
      });
      section_css[sectionName] = sectionRoot.toString();
    }

    // Build global CSS string
    const globalRoot = postcss.root();
    globalRules.forEach((rule) => {
      globalRoot.append(rule.clone());
    });
    global_css = globalRoot.toString();

    // If we couldn't separate anything, keep everything as global
    if (Object.keys(section_css).length === 0) {
      global_css = baseCss;
      warnings.push('Could not identify section-specific CSS rules; keeping all CSS as global');
    }
  } catch (error) {
    warnings.push(`CSS parsing failed: ${error.message}; keeping all CSS as global`);
    global_css = baseCss;
  }

  return { global_css, section_css, warnings };
}

/**
 * Migrate a single template
 */
async function migrateTemplate(
  template: any,
  dryRun: boolean
): Promise<MigrationResult> {
  const result: MigrationResult = {
    templateId: template.id,
    templateName: template.name,
    success: false,
    layout_html: '',
    sections: {},
    global_css: '',
    section_css: {},
    errors: [],
    warnings: [],
  };

  try {
    // Extract layout and sections from html_template
    const {
      layout_html,
      sections,
      warnings: layoutWarnings,
    } = extractLayoutAndSections(template.html_template || '');

    result.layout_html = layout_html;
    result.sections = sections;
    result.warnings.push(...layoutWarnings);

    // Separate CSS into global and section-specific
    const {
      global_css,
      section_css,
      warnings: cssWarnings,
    } = separateCss(template.base_css || '');

    result.global_css = global_css;
    result.section_css = section_css;
    result.warnings.push(...cssWarnings);

    // Update template in database (if not dry run)
    if (!dryRun) {
      await prisma.template.update({
        where: { id: template.id },
        data: {
          layout_html,
          sections,
          global_css,
          section_css,
        },
      });
    }

    result.success = true;
  } catch (error) {
    result.errors.push(`Migration failed: ${error.message}`);
  }

  return result;
}

/**
 * Validate migrated template by composing it and comparing with original
 */
async function validateMigration(
  original: any,
  migrated: MigrationResult
): Promise<{ valid: boolean; discrepancies: string[] }> {
  const discrepancies: string[] = [];

  // Compose the migrated template
  let composedHtml = migrated.layout_html;

  for (const [sectionName, sectionContent] of Object.entries(migrated.sections)) {
    const placeholder = `{{#> section "${sectionName}"}}{{/section}}`;
    const wrapped = `{{#render_section "${sectionName}"}}${sectionContent}{{/render_section}}`;
    composedHtml = composedHtml.replace(placeholder, wrapped);
  }

  // Compare composed HTML with original (normalize whitespace more aggressively)
  const normalizeHtml = (html: string) => {
    return html
      .replace(/\s+/g, ' ') // Replace all whitespace with single space
      .replace(/>\s+</g, '><') // Remove whitespace between tags
      .trim();
  };

  const originalNormalized = normalizeHtml(original.html_template || '');
  const composedNormalized = normalizeHtml(composedHtml);

  if (originalNormalized !== composedNormalized) {
    // Calculate similarity percentage
    const similarity = calculateSimilarity(originalNormalized, composedNormalized);
    if (similarity < 0.95) {
      discrepancies.push(
        `Composed HTML differs from original (${(similarity * 100).toFixed(1)}% similar)`
      );
    }
  }

  // Compare CSS (normalize and check for significant differences)
  const normalizeCss = (css: string) => {
    return css
      .replace(/\s+/g, ' ')
      .replace(/;\s*}/g, '}') // Normalize rule endings
      .replace(/{\s*/g, '{')
      .replace(/}\s*/g, '}')
      .trim();
  };

  const originalCss = normalizeCss(original.base_css || '');
  const composedCss = normalizeCss(
    [migrated.global_css, ...Object.values(migrated.section_css)].join('\n')
  );

  if (originalCss !== composedCss) {
    const similarity = calculateSimilarity(originalCss, composedCss);
    if (similarity < 0.95) {
      discrepancies.push(
        `Composed CSS differs from original (${(similarity * 100).toFixed(1)}% similar)`
      );
    }
  }

  return {
    valid: discrepancies.length === 0,
    discrepancies,
  };
}

/**
 * Calculate similarity between two strings (0-1)
 */
function calculateSimilarity(str1: string, str2: string): number {
  const longer = str1.length > str2.length ? str1 : str2;
  const shorter = str1.length > str2.length ? str2 : str1;

  if (longer.length === 0) {
    return 1.0;
  }

  const editDistance = levenshteinDistance(longer, shorter);
  return (longer.length - editDistance) / longer.length;
}

/**
 * Calculate Levenshtein distance between two strings
 */
function levenshteinDistance(str1: string, str2: string): number {
  const matrix: number[][] = [];

  for (let i = 0; i <= str2.length; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= str1.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= str2.length; i++) {
    for (let j = 1; j <= str1.length; j++) {
      if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }

  return matrix[str2.length][str1.length];
}

/**
 * Main migration function
 */
async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  console.log('='.repeat(80));
  console.log('Template Migration Script');
  console.log('='.repeat(80));
  console.log(`Mode: ${dryRun ? 'DRY RUN (no changes will be made)' : 'LIVE (changes will be applied)'}`);
  console.log('');

  try {
    // Load all templates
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
      },
    });

    console.log(`Found ${templates.length} templates to migrate\n`);

    if (templates.length === 0) {
      console.log('No templates found. Exiting.');
      return;
    }

    const results: MigrationResult[] = [];
    let successCount = 0;
    let failureCount = 0;

    // Migrate each template
    for (const template of templates) {
      console.log(`\nMigrating template: ${template.name} (${template.id})`);
      console.log('-'.repeat(80));

      const result = await migrateTemplate(template, dryRun);
      results.push(result);

      if (result.success) {
        successCount++;
        console.log('✓ Migration successful');

        // Validate migration
        const validation = await validateMigration(template, result);
        if (!validation.valid) {
          console.log('⚠ Validation warnings:');
          validation.discrepancies.forEach((d) => console.log(`  - ${d}`));
        }
      } else {
        failureCount++;
        console.log('✗ Migration failed');
        result.errors.forEach((e) => console.log(`  Error: ${e}`));
      }

      if (result.warnings.length > 0) {
        console.log('Warnings:');
        result.warnings.forEach((w) => console.log(`  - ${w}`));
      }

      // Show summary of changes
      console.log(`\nSections extracted: ${Object.keys(result.sections).length}`);
      console.log(`Section CSS rules: ${Object.keys(result.section_css).length}`);
      console.log(`Layout HTML length: ${result.layout_html.length} chars`);
      console.log(`Global CSS length: ${result.global_css.length} chars`);
    }

    // Print summary
    console.log('\n' + '='.repeat(80));
    console.log('Migration Summary');
    console.log('='.repeat(80));
    console.log(`Total templates: ${templates.length}`);
    console.log(`Successful: ${successCount}`);
    console.log(`Failed: ${failureCount}`);

    if (dryRun) {
      console.log('\n⚠ DRY RUN MODE: No changes were made to the database');
      console.log('Run without --dry-run to apply changes');
    } else {
      console.log('\n✓ Migration complete! Changes have been applied to the database');
    }
  } catch (error) {
    console.error('Fatal error during migration:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

// Run migration
main();
