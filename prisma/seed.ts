// prisma/seed.ts
import { PrismaClient, SubscriptionTier } from '@prisma/client'; // Corrected enum import
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

// Helper function to read template files and create/upsert a template
async function seedTemplate(
  templateKey: string, // e.g., "modern-professional-v1"
  displayName: string,
  description: string,
  previewImageUrl: string,
  tier: SubscriptionTier, // Corrected enum type
) {
  const templateDir = path.join(
    __dirname,
    'seed_data',
    'templates',
    templateKey,
  );
  const htmlFilePath = path.join(templateDir, 'template.html');
  const cssFilePath = path.join(templateDir, 'styles.css');

  if (!fs.existsSync(htmlFilePath) || !fs.existsSync(cssFilePath)) {
    console.warn(
      `Skipping template "${displayName}": HTML or CSS file not found in ${templateDir}`,
    );
    return null;
  }

  const htmlStructure = fs.readFileSync(htmlFilePath, 'utf-8');
  const cssStyles = fs.readFileSync(cssFilePath, 'utf-8');

  try {
    const template = await prisma.template.upsert({
      where: { name: displayName }, // Assumes 'name' is unique as confirmed
      update: {
        // Define what to update if it exists, e.g., description, files, tier
        description,
        html_structure: htmlStructure,
        css_styles: cssStyles,
        preview_image_url: previewImageUrl,
        required_tier: tier,
      },
      create: {
        name: displayName,
        description,
        html_structure: htmlStructure,
        css_styles: cssStyles,
        preview_image_url: previewImageUrl,
        required_tier: tier,
      },
    });
    console.log(`Upserted template: "${displayName}" with id: ${template.id}`);
    return template;
  } catch (error) {
    console.error(`Failed to upsert template "${displayName}":`, error);
    return null;
  }
}

async function main() {
  console.log(`Start seeding ...`);

  // --- Seed Default Template(s) ---
  await seedTemplate(
    'modern-professional-v1', // Directory and file prefix
    'Modern Professional v1', // Display Name in DB
    'A clean, modern template suitable for various professional roles, featuring a clear header and distinct sections. Based on user-provided example.',
    '/assets/template_previews/modern_professional_v1.png', // Placeholder
    SubscriptionTier.FREE, // Using the correct enum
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
