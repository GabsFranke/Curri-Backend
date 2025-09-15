// prisma/seed.ts
import { PrismaClient, SubscriptionTier } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

// Interface for style data
interface StyleData {
  key: string;
  name: string;
  description: string;
  sort_order: number;
  icon?: string;
  color?: string;
}

// Load all style data from individual JSON files
export function loadStyleData(): StyleData[] {
  const stylesDir = path.join(__dirname, 'seed_data', 'styles');

  if (!fs.existsSync(stylesDir)) {
    console.warn(
      `Styles directory not found at ${stylesDir}. No styles will be seeded.`,
    );
    return [];
  }

  try {
    const files = fs.readdirSync(stylesDir);
    const styleFiles = files.filter(
      (file) => file.endsWith('.json') && file !== 'README.md',
    );

    const styles: StyleData[] = [];
    for (const file of styleFiles) {
      const filePath = path.join(stylesDir, file);
      const fileContent = fs.readFileSync(filePath, 'utf-8');
      const styleData = JSON.parse(fileContent) as StyleData;
      styles.push(styleData);
    }

    // Sort styles by sort_order
    return styles.sort((a, b) => a.sort_order - b.sort_order);
  } catch (error) {
    console.error(`Failed to load style data: ${error}`);
    return [];
  }
}

// Load detailed data for a specific style
export function loadStyleDetails(styleKey: string): StyleData | null {
  const stylePath = path.join(
    __dirname,
    'seed_data',
    'styles',
    `${styleKey}.json`,
  );

  if (!fs.existsSync(stylePath)) {
    console.warn(
      `Style details file not found for ${styleKey} at ${stylePath}`,
    );
    return null;
  }

  try {
    const styleContent = fs.readFileSync(stylePath, 'utf-8');
    return JSON.parse(styleContent) as StyleData;
  } catch (error) {
    console.error(`Failed to parse style details for ${styleKey}: ${error}`);
    return null;
  }
}

// Seed a specific style
export async function seedStyle(styleKey: string): Promise<StyleData | null> {
  const styleData = loadStyleDetails(styleKey);

  if (!styleData) {
    console.error(`Cannot seed style ${styleKey}: Details not found`);
    return null;
  }

  try {
    // First check if a style with this name already exists
    const existingStyle = await prisma.templateStyle.findFirst({
      where: { name: styleData.name },
    });

    let style;
    if (existingStyle) {
      // Update existing style
      style = await prisma.templateStyle.update({
        where: { id: existingStyle.id },
        data: {
          description: styleData.description,
          sort_order: styleData.sort_order,
        },
      });
      console.log(`Updated style: "${style.name}" with id: ${style.id}`);
    } else {
      // Create new style
      style = await prisma.templateStyle.create({
        data: {
          name: styleData.name,
          description: styleData.description,
          sort_order: styleData.sort_order,
        },
      });
      console.log(`Created style: "${style.name}" with id: ${style.id}`);
    }

    return styleData;
  } catch (error) {
    console.error(`Failed to seed style ${styleKey}:`, error);
    return null;
  }
}

// Seed all styles
export async function seedStyles(): Promise<void> {
  console.log('Seeding styles...');

  const stylesData = loadStyleData();
  if (!stylesData || stylesData.length === 0) {
    console.log('No styles to seed');
    return;
  }

  for (const styleData of stylesData) {
    await seedStyle(styleData.key);
  }

  console.log('Styles seeding completed.');
}

// Find style by key
export async function findStyleByKey(styleKey: string) {
  const styleData = loadStyleDetails(styleKey);
  if (!styleData) {
    return null;
  }

  return await prisma.templateStyle.findFirst({
    where: { name: styleData.name },
  });
}

// Find style by name
export async function findStyleByName(styleName: string) {
  return await prisma.templateStyle.findFirst({
    where: { name: styleName },
  });
}

// Assign template to styles
async function assignTemplateToStyles(templateId: string, styleKeys: string[]) {
  const styles = [];

  for (const styleKey of styleKeys) {
    const style = await findStyleByKey(styleKey);

    if (!style) {
      console.error(
        `Cannot assign template to style: Style with key "${styleKey}" not found`,
      );
      continue;
    }

    styles.push(style);
  }

  try {
    // Create or update relations in the junction table
    for (const style of styles) {
      await prisma.templateStyleRelation.upsert({
        where: {
          template_id_style_id: {
            template_id: templateId,
            style_id: style.id,
          },
        },
        update: {}, // No update needed if the relation already exists
        create: {
          template_id: templateId,
          style_id: style.id,
        },
      });
    }

    console.log(
      `Assigned template ${templateId} to styles: ${styles.map((s) => s.name).join(', ')}`,
    );
    return true;
  } catch (error) {
    console.error(`Failed to assign template ${templateId} to styles:`, error);
    return false;
  }
}

// Helper function to read template files and create/upsert a template
export async function seedTemplate(
  templateKey: string, // e.g., "modern-professional-v1"
  displayName: string,
  description: string,
  previewImageUrl: string,
  styleKeys: string[] = [], // Changed to array of style keys
) {
  const templateDir = path.join(
    __dirname,
    'seed_data',
    'templates',
    templateKey,
  );
  const htmlFilePath = path.join(templateDir, 'template.html');
  const styleVariablesPath = path.join(templateDir, 'style-variables.json');
  const stylesCssPath = path.join(templateDir, 'styles.css');

  if (
    !fs.existsSync(htmlFilePath) ||
    !fs.existsSync(styleVariablesPath) ||
    !fs.existsSync(stylesCssPath)
  ) {
    console.warn(
      `Skipping template "${displayName}": Required file not found in ${templateDir}`,
    );
    return null;
  }

  const htmlTemplate = fs.readFileSync(htmlFilePath, 'utf-8');
  const baseCss = fs.readFileSync(stylesCssPath, 'utf-8');
  let styleVariables: any = {};

  try {
    const styleVariablesContent = fs.readFileSync(styleVariablesPath, 'utf-8');
    styleVariables = JSON.parse(styleVariablesContent);
  } catch (error) {
    console.warn(
      `Failed to parse style-variables.json for template "${displayName}". Using default empty styles. Error: ${error}`,
    );
  }

  try {
    const template = await prisma.template.upsert({
      where: { seed_key: templateKey }, // Use the new unique key
      update: {
        name: displayName,
        description,
        html_template: htmlTemplate,
        style_variables: styleVariables,
        base_css: baseCss,
        preview_image_url: previewImageUrl,
      },
      create: {
        seed_key: templateKey, // Set the key on creation
        name: displayName,
        description,
        html_template: htmlTemplate,
        style_variables: styleVariables,
        base_css: baseCss,
        preview_image_url: previewImageUrl,
        is_public: true, // Default seeded templates to public
      },
    });

    // Assign styles to template
    if (styleKeys.length > 0) {
      await assignTemplateToStyles(template.id, styleKeys);
    }

    console.log(`Upserted template: "${displayName}" with id: ${template.id}`);
    return template;
  } catch (error) {
    console.error(`Failed to upsert template "${displayName}":`, error);
    return null;
  }
}

async function main() {
  console.log(`Start seeding ...`);

  // --- Seed Styles ---
  await seedStyles();

  // --- Seed Default Template(s) ---
  await seedTemplate(
    'modern-professional-v1', // Directory and file prefix
    'Modern Professional v1', // Display Name in DB
    'A clean, modern template suitable for various professional roles, featuring a clear header and distinct sections. Based on user-provided example.',
    '/assets/template_previews/modern_professional_v1.png', // Placeholder
    ['modern'], // Assign to modern style using key
  );

  // Example for adding another template:
  // await seedTemplate(
  //   'classic-compact-v1',
  //   'Classic Compact v1',
  //   'A traditional, compact template, ideal for formal CVs.',
  //   '/assets/template_previews/classic_compact_v1.png',
  //   ['classic'], // Using style category key instead of name
  // );

  console.log(`Seeding finished.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
