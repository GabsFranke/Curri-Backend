import * as fs from 'fs';
import * as path from 'path';

/**
 * Script to fix hardcoded date separators in CV templates
 * Replaces " – " with conditional logic that only shows separator when both dates exist
 */

const templatesDir = path.join(__dirname, '../prisma/seed_data/templates');

// Pattern to match date ranges with hardcoded separator
const dateRangePatterns = [
  // Pattern 1: start_date}} – <span...end_date
  {
    regex: /(\{\{formatDate [^}]+\.start_date\}\})\s*–\s*(<span[^>]*data-editable[^>]*data-path="[^"]+\.end_date">)/g,
    replacement: '$1{{#if $PATH_START}}{{#if $PATH_END}} – {{/if}}{{/if}}$2'
  },
  // Pattern 2: start_date}}</span> – <span...end_date
  {
    regex: /(\{\{formatDate [^}]+\.start_date\}\}<\/span>)\s*–\s*(<span[^>]*data-editable[^>]*data-path="[^"]+\.end_date">)/g,
    replacement: '$1{{#if $PATH_START}}{{#if $PATH_END}} – {{/if}}{{/if}}$2'
  },
  // Pattern 3: Within same span - start_date}} – {{formatDate...end_date
  {
    regex: /(\{\{formatDate ([^}]+)\.start_date\}\})\s*–\s*(\{\{formatDate \2\.end_date\}\})/g,
    replacement: '$1{{#if $2.start_date}}{{#if $2.end_date}} – {{/if}}{{/if}}$3'
  }
];

function extractPathFromMatch(match: string): { start: string; end: string } | null {
  // Extract path from data-path attribute or handlebars expression
  const pathMatch = match.match(/data-path="([^"]+)\.(?:start_date|end_date)"/);
  if (pathMatch) {
    const basePath = pathMatch[1];
    return {
      start: `${basePath}.start_date`,
      end: `${basePath}.end_date`
    };
  }
  
  // Try to extract from formatDate expression
  const formatMatch = match.match(/formatDate\s+([^}]+)\.(?:start_date|end_date)/);
  if (formatMatch) {
    const basePath = formatMatch[1];
    return {
      start: `${basePath}.start_date`,
      end: `${basePath}.end_date`
    };
  }
  
  return null;
}

function fixDateSeparators(content: string): string {
  let fixed = content;
  
  // Pattern 1: Find all occurrences of " – " (en dash) between date fields with formatDate
  const regexEnDash = /(\{\{formatDate\s+([^}]+)\.start_date\}\}(?:<\/span>)?)\s*–\s*((?:<span[^>]*>)?\{\{formatDate\s+\2\.end_date\}\})/g;
  
  fixed = fixed.replace(regexEnDash, (match, before, path, after) => {
    // Add conditional logic to only show separator when both dates exist
    return `${before}{{#if ${path}.start_date}}{{#if ${path}.end_date}} – {{/if}}{{/if}}${after}`;
  });
  
  // Pattern 2: Find all occurrences of " - " (hyphen) between date fields with formatDate
  const regexHyphen = /(\{\{formatDate\s+([^}]+)\.start_date\}\}(?:<\/span>)?)\s*-\s*((?:<span[^>]*>)?\{\{formatDate\s+\2\.end_date\}\})/g;
  
  fixed = fixed.replace(regexHyphen, (match, before, path, after) => {
    // Add conditional logic to only show separator when both dates exist (keep hyphen)
    return `${before}{{#if ${path}.start_date}}{{#if ${path}.end_date}} - {{/if}}{{/if}}${after}`;
  });
  
  // Pattern 3: Handle cases with <span> - </span> structure (corporate-creative-fusion style)
  // This handles: <span data-editable...>{{start_date}}</span>\n    <span> - </span>\n    <span data-editable...>{{end_date}}</span>
  const regexSpanSeparator = /(<span data-editable[^>]*data-path="([^"]+)\.start_date">\{\{start_date\}\}<\/span>)\s*<span>\s*-\s*<\/span>\s*(<span data-editable[^>]*data-path="\2\.end_date">\{\{end_date\}\}<\/span>)/g;
  
  fixed = fixed.replace(regexSpanSeparator, (match, before, path, after) => {
    // Add conditional logic around the separator span
    return `${before}{{#if ${path}.start_date}}{{#if ${path}.end_date}}<span> - </span>{{/if}}{{/if}}${after}`;
  });
  
  return fixed;
}

function processTemplateFile(filePath: string): boolean {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const fixed = fixDateSeparators(content);
    
    if (content !== fixed) {
      fs.writeFileSync(filePath, fixed, 'utf-8');
      console.log(`✓ Fixed: ${path.basename(path.dirname(filePath))}/index.ts`);
      return true;
    }
    
    return false;
  } catch (error) {
    console.error(`✗ Error processing ${filePath}:`, error);
    return false;
  }
}

function main() {
  console.log('Fixing date separators in CV templates...\n');
  
  const templates = fs.readdirSync(templatesDir);
  let fixedCount = 0;
  
  for (const template of templates) {
    const templatePath = path.join(templatesDir, template);
    const indexPath = path.join(templatePath, 'index.ts');
    
    if (fs.existsSync(indexPath) && fs.statSync(templatePath).isDirectory()) {
      if (processTemplateFile(indexPath)) {
        fixedCount++;
      }
    }
  }
  
  console.log(`\nDone! Fixed ${fixedCount} template(s).`);
}

main();
