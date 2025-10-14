// backend/prisma/scripts/extract-templates.ts
import { PrismaClient, Template } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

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

async function main() {
  const templateIds = process.argv.slice(2);

  if (templateIds.length === 0) {
    console.error('Please provide at least one template ID.');
    console.error(
      'Usage: npm run extract-templates -- <template-id-1> [template-id-2] ...',
    );
    process.exit(1);
  }

  console.log(`Extracting ${templateIds.length} template(s)...`);

  for (const templateId of templateIds) {
    try {
      await extractTemplate(templateId);
    } catch (error) {
      console.error(
        `Failed to extract template with ID "${templateId}":`,
        error,
      );
      // Continue with other templates even if one fails
    }
  }

  console.log('Template extraction completed.');
  await prisma.$disconnect();
}

async function extractTemplate(templateId: string) {
  console.log(`Extracting template with ID: "${templateId}"`);

  // Fetch template with style relations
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

  if (!template) {
    throw new Error(`Template with ID "${templateId}" not found`);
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

  // Create template.html file
  const htmlFilePath = path.join(templateDir, 'template.html');
  fs.writeFileSync(htmlFilePath, template.html_template, 'utf-8');
  console.log(`Created HTML file: ${htmlFilePath}`);

  // Create styles.css file
  const cssFilePath = path.join(templateDir, 'styles.css');
  fs.writeFileSync(cssFilePath, template.base_css, 'utf-8');
  console.log(`Created CSS file: ${cssFilePath}`);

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

  // Create index.ts file
  const indexFilePath = path.join(templateDir, 'index.ts');
  const indexContent = `import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);
const stylesCss = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8');
const templateHtml = fs.readFileSync(
  path.join(__dirname, 'template.html'),
  'utf-8',
);

export const ${dirName.replace(/[^a-zA-Z0-9_]/g, '_')}Data = {
  seed_key: '${template.seed_key || dirName}',
  name: '${template.name.replace(/'/g, "\\'")}',
  description: '${template.description ? template.description.replace(/'/g, "\\'") : ''}',
  styleIds: ${JSON.stringify(styleIds, null, 2)},
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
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
