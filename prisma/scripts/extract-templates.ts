import 'dotenv/config';
// backend/prisma/scripts/extract-templates.ts
import { PrismaClient, Template } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

// Define a type that includes the style relations for templates
type TemplateWithRelations = Template & {
  styleRelations: Array<{
    style_id: string;
    style: {
      id: string;
      name: string;
    };
  }>;
};

// The text lands inside a backtick string in the generated index.ts. A backslash
// must survive it: CSS like content: "\2022" is otherwise an octal escape, which
// fails to compile, and other escapes silently change the CSS.
const forTemplateLiteral = (text: string): string =>
  text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.error('Please provide template IDs or --user <user-id>.');
    console.error('Usage:');
    console.error(
      '  npm run extract:templates -- <template-id-1> [template-id-2] ...',
    );
    console.error('  npm run extract:templates -- --user <user-id>');
    process.exit(1);
  }

  let templates: TemplateWithRelations[] = [];

  if (args[0] === '--user' && args[1]) {
    const userId = args[1];
    console.log(`Extracting all templates for user: ${userId}`);
    templates = await prisma.template.findMany({
      where: { auth0_user_id: userId },
      include: {
        styleRelations: {
          include: {
            style: true,
          },
        },
      },
    });
    console.log(`Found ${templates.length} template(s) for user ${userId}.`);
  } else {
    // Extract specific template IDs
    console.log(`Extracting ${args.length} template(s)...`);
    for (const templateId of args) {
      try {
        const template = await prisma.template.findUnique({
          where: { id: templateId },
          include: {
            styleRelations: {
              include: {
                style: true,
              },
            },
          },
        });
        if (template) {
          templates.push(template);
        } else {
          console.error(`Template with ID "${templateId}" not found`);
        }
      } catch (error) {
        console.error(
          `Failed to fetch template with ID "${templateId}":`,
          error,
        );
      }
    }
  }

  // Extract all templates
  for (const template of templates) {
    try {
      await extractTemplate(template);
    } catch (error) {
      console.error(
        `Failed to extract template "${template.name}" (${template.id}):`,
        error,
      );
      // Continue with other templates even if one fails
    }
  }

  console.log(
    `Template extraction completed. Extracted ${templates.length} template(s).`,
  );
  await prisma.$disconnect();
}

async function extractTemplate(template: TemplateWithRelations) {
  console.log(`Extracting template: "${template.name}" (${template.id})`);

  if (!template) {
    throw new Error('Template is null or undefined');
  }

  // Generate a directory name based on seed_key or template name
  const dirName =
    template.seed_key ||
    template.name
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '');
  const templateDir = path.join(
    __dirname,
    '..',
    'seed_data',
    'templates',
    dirName,
  );

  // Create directory if it doesn't exist
  if (!fs.existsSync(templateDir)) {
    fs.mkdirSync(templateDir, { recursive: true });
    console.log(`Created directory: ${templateDir}`);
  } else {
    console.log(`Directory already exists: ${templateDir}`);
  }

  // Extract style IDs (now using style names as IDs)
  const styleIds = template.styleRelations.map((relation) => relation.style.id);

  // Create style-variables.json file
  const styleVariablesPath = path.join(templateDir, 'style-variables.json');
  const styleVariables =
    typeof template.style_variables === 'object'
      ? template.style_variables
      : {};
  fs.writeFileSync(
    styleVariablesPath,
    JSON.stringify(styleVariables, null, 2),
    'utf-8',
  );
  console.log(`Created style variables file: ${styleVariablesPath}`);

  // Create index.ts file with NEW ARCHITECTURE
  const indexFilePath = path.join(templateDir, 'index.ts');
  
  // Extract new architecture fields
  const layoutHtml = template.layout_html || '';
  const sections = (template.sections as Record<string, string>) || {};
  const globalCss = template.global_css || '';
  const sectionCss = (template.section_css as Record<string, string>) || {};
  
  const indexContent = `import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// NEW ARCHITECTURE: Layout HTML (structure with section placeholders)
const layoutHtml = \`${forTemplateLiteral(layoutHtml)}\`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = ${JSON.stringify(sections, null, 2)};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = \`${forTemplateLiteral(globalCss)}\`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = ${JSON.stringify(sectionCss, null, 2)};

export const ${dirName.replace(/[^a-zA-Z0-9_]/g, '_')}Data = {
  seed_key: '${template.seed_key || dirName}',
  name: ${JSON.stringify(template.name)},
  description: \`${forTemplateLiteral(template.description ?? '')}\`,
  styleIds: ${JSON.stringify(styleIds, null, 2)},
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: ${template.is_public},
};
`;
  fs.writeFileSync(indexFilePath, indexContent, 'utf-8');
  console.log(`Created index file: ${indexFilePath}`);

  console.log(
    `Successfully extracted template "${template.name}" to ${templateDir}`,
  );
}

main().catch((error) => {
  console.error('Error extracting templates:', error);
  process.exit(1);
});
