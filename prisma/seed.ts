// prisma/seed.ts
import { PrismaClient, SubscriptionTier } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

// Helper function to read template files and create/upsert a template
async function seedTemplate(
  templateKey: string, // e.g., "modern-professional-v1"
  displayName: string,
  description: string,
  previewImageUrl: string,
  tier: SubscriptionTier,
  categoryName: string, // Added category name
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

  // Find or create category ID
  let category = await prisma.templateCategory.findFirst({
    where: { name: categoryName },
  });

  if (!category) {
    console.warn(
      `Category "${categoryName}" not found. Attempting to create it.`,
    );
    category = await prisma.templateCategory.create({
      data: {
        name: categoryName,
        description: `Auto-generated category for ${categoryName}`,
        sort_order: 0, // Default sort order
      },
    });
    console.log(`Created category: "${category.name}" with id: ${category.id}`);
  }

  try {
    const template = await prisma.template.upsert({
      where: { name: displayName }, // 'name' is now unique in the schema
      update: {
        description,
        html_template: htmlTemplate,
        style_variables: styleVariables,
        base_css: baseCss,
        preview_image_url: previewImageUrl,
        required_tier: tier,
        categoryId: category.id, // Add category
      },
      create: {
        name: displayName,
        description,
        html_template: htmlTemplate,
        style_variables: styleVariables,
        base_css: baseCss,
        preview_image_url: previewImageUrl,
        required_tier: tier,
        categoryId: category.id, // Add category
        is_public: true, // Default seeded templates to public
      },
    });
    console.log(
      `Upserted template: "${displayName}" with id: ${template.id} in category: "${category.name}"`,
    );
    return template;
  } catch (error) {
    console.error(`Failed to upsert template "${displayName}":`, error);
    return null;
  }
}

async function main() {
  console.log(`Start seeding ...`);

  // --- Seed Default Template Category ---
  const defaultCategoryName = 'General';
  let defaultCategory = await prisma.templateCategory.findFirst({
    where: { name: defaultCategoryName },
  });

  if (!defaultCategory) {
    defaultCategory = await prisma.templateCategory.create({
      data: {
        name: defaultCategoryName,
        description: 'General purpose templates',
        sort_order: 0,
      },
    });
    console.log(
      `Created category: "${defaultCategory.name}" with id: ${defaultCategory.id}`,
    );
  } else {
    console.log(
      `Found existing category: "${defaultCategory.name}" with id: ${defaultCategory.id}`,
    );
  }

  // --- Seed Default Template(s) ---
  await seedTemplate(
    'modern-professional-v1', // Directory and file prefix
    'Modern Professional v1', // Display Name in DB
    'A clean, modern template suitable for various professional roles, featuring a clear header and distinct sections. Based on user-provided example.',
    '/assets/template_previews/modern_professional_v1.png', // Placeholder
    SubscriptionTier.FREE, // Using the correct enum
    defaultCategoryName, // Assign to default category
  );

  // Example for adding another template:
  // await seedTemplate(
  //   'classic-compact-v1',
  //   'Classic Compact v1',
  //   'A traditional, compact template, ideal for academic or formal CVs.',
  //   '/assets/template_previews/classic_compact_v1.png',
  //   SubscriptionTier.PREMIUM, // Using the correct enum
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
