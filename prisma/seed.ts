// prisma/seed.ts
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

// Interface for style data
interface StyleData {
  key: string;
  name: string;
  description: string;
  sort_order: number;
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
    // Use the style key as the ID
    const styleId = styleKey;

    // Check if a style with this ID already exists
    const existingStyle = await prisma.templateStyle.findUnique({
      where: { id: styleId },
    });

    let style;
    if (existingStyle) {
      // Update existing style
      style = await prisma.templateStyle.update({
        where: { id: styleId },
        data: {
          name: styleData.name,
          description: styleData.description,
          sort_order: styleData.sort_order,
        },
      });
      console.log(`Updated style: "${style.name}" with id: ${style.id}`);
    } else {
      // Create new style with the style key as ID
      style = await prisma.templateStyle.create({
        data: {
          id: styleId,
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
  // With the new schema, the style key is the ID
  return await prisma.templateStyle.findUnique({
    where: { id: styleKey },
  });
}

// Find style by name
export async function findStyleByName(styleName: string) {
  // With the new schema, name is unique, so we can use findFirst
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
  previewImageUrl: string | null,
  styleKeys: string[] = [], // Changed to array of style keys
) {
  const templateDir = path.join(
    __dirname,
    'seed_data',
    'templates',
    templateKey,
  );
  const indexFilePath = path.join(templateDir, 'index.ts');

  if (!fs.existsSync(indexFilePath)) {
    console.warn(
      `Skipping template "${displayName}": Index file not found at ${indexFilePath}`,
    );
    return null;
  }

  try {
    // Load the template data from the index.ts file
    delete require.cache[require.resolve(indexFilePath)];
    const templateData = require(indexFilePath);
    const templateExportKey = Object.keys(templateData).find(
      (key) => key !== 'default' && typeof templateData[key] === 'object',
    );

    if (!templateExportKey || !templateData[templateExportKey]) {
      console.warn(
        `Skipping template "${displayName}": Invalid template data format in ${indexFilePath}`,
      );
      return null;
    }

    const templateInfo = templateData[templateExportKey];

    // Extract template data - NEW ARCHITECTURE
    const layoutHtml = templateInfo.layout_html || '';
    const sections = templateInfo.sections || {};
    const globalCss = templateInfo.global_css || '';
    const sectionCss = templateInfo.section_css || {};
    const styleVariables = templateInfo.style_variables || {};
    const seedKey = templateInfo.seed_key || templateKey;
    const styleIds = templateInfo.styleIds || styleKeys;

    // DEPRECATED: Fallback to old fields if new fields are empty
    const htmlTemplate = templateInfo.html_template || '';
    const baseCss = templateInfo.base_css || '';

    const updateData: any = {
      name: templateInfo.name || displayName,
      description: templateInfo.description || description,
      // NEW ARCHITECTURE FIELDS
      layout_html: layoutHtml,
      sections: sections,
      global_css: globalCss,
      section_css: sectionCss,
      style_variables: styleVariables,
      // DEPRECATED: Keep for backward compatibility
      html_template: htmlTemplate,
      base_css: baseCss,
      is_public:
        templateInfo.is_public !== undefined ? templateInfo.is_public : true,
    };

    const createData: any = {
      seed_key: seedKey,
      name: templateInfo.name || displayName,
      description: templateInfo.description || description,
      // NEW ARCHITECTURE FIELDS
      layout_html: layoutHtml,
      sections: sections,
      global_css: globalCss,
      section_css: sectionCss,
      style_variables: styleVariables,
      // DEPRECATED: Keep for backward compatibility
      html_template: htmlTemplate,
      base_css: baseCss,
      is_public:
        templateInfo.is_public !== undefined ? templateInfo.is_public : true,
    };

    // Only set preview_image_url if provided (don't overwrite with null on update)
    if (previewImageUrl !== null) {
      updateData.preview_image_url = previewImageUrl;
      createData.preview_image_url = previewImageUrl;
    }

    const template = await prisma.template.upsert({
      where: { seed_key: seedKey },
      update: updateData,
      create: createData,
    });

    // Assign styles to template
    if (styleIds.length > 0) {
      await assignTemplateToStyles(template.id, styleIds);
    }

    console.log(
      `Upserted template: "${templateInfo.name || displayName}" with id: ${template.id}`,
    );
    return template;
  } catch (error) {
    console.error(`Failed to upsert template "${displayName}":`, error);
    return null;
  }
}

// Automatically discover and seed all templates
async function seedAllTemplates() {
  const templatesDir = path.join(__dirname, 'seed_data', 'templates');

  if (!fs.existsSync(templatesDir)) {
    console.warn(
      `Templates directory not found at ${templatesDir}. No templates will be seeded.`,
    );
    return;
  }

  try {
    const templateDirs = fs
      .readdirSync(templatesDir, { withFileTypes: true })
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name);

    console.log(`Found ${templateDirs.length} template(s) to seed`);

    for (const templateKey of templateDirs) {
      const indexFilePath = path.join(templatesDir, templateKey, 'index.ts');

      if (!fs.existsSync(indexFilePath)) {
        console.warn(
          `Skipping template directory "${templateKey}": index.ts not found`,
        );
        continue;
      }

      try {
        // Load the template data from the index.ts file
        delete require.cache[require.resolve(indexFilePath)];
        const templateData = require(indexFilePath);
        const templateExportKey = Object.keys(templateData).find(
          (key) => key !== 'default' && typeof templateData[key] === 'object',
        );

        if (!templateExportKey || !templateData[templateExportKey]) {
          console.warn(
            `Skipping template "${templateKey}": Invalid template data format`,
          );
          continue;
        }

        const templateInfo = templateData[templateExportKey];

        // Use metadata from index.ts or fallback to directory name
        // Don't set preview_image_url if not provided - let thumbnail generation handle it
        await seedTemplate(
          templateKey,
          templateInfo.name || templateKey,
          templateInfo.description || `Template: ${templateKey}`,
          templateInfo.preview_image_url || null,
          templateInfo.styleIds || [],
        );
      } catch (error) {
        console.error(`Failed to seed template "${templateKey}":`, error);
      }
    }
  } catch (error) {
    console.error('Failed to read templates directory:', error);
  }
}

async function main() {
  console.log(`Start seeding ...`);

  // --- Seed Styles ---
  await seedStyles();

  // --- Seed All Templates ---
  await seedAllTemplates();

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
