import 'dotenv/config';
// backend/prisma/scripts/delete-all-templates.ts
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  console.log(
    'This script will delete ALL templates, style relations, and template styles from the database.',
  );
  console.log('This action cannot be undone.');
  console.log('');

  try {
    // First, count how many templates will be deleted
    const templateCount = await prisma.template.count();
    console.log(`Found ${templateCount} template(s) that will be deleted.`);

    if (templateCount === 0) {
      console.log('No templates found to delete.');
      await prisma.$disconnect();
      return;
    }

    // For automation purposes, we'll proceed with deletion
    // In a production environment, you might want to add proper readline confirmation

    // First, delete all CV metadata that references templates
    console.log('Deleting all CV metadata that references templates...');
    const cvMetadataDeleteResult = await prisma.cvMetadata.deleteMany({});
    console.log(
      `Deleted ${cvMetadataDeleteResult.count} CV metadata record(s).`,
    );

    // Delete all style relations next (due to foreign key constraints)
    const styleRelationsDeleteResult =
      await prisma.templateStyleRelation.deleteMany({});
    console.log(`Deleted ${styleRelationsDeleteResult.count} style relations.`);

    // Finally delete all templates
    const templatesDeleteResult = await prisma.template.deleteMany({});

    // Also delete all template styles to completely clear the constraints
    const templateStylesDeleteResult = await prisma.templateStyle.deleteMany(
      {},
    );
    console.log(
      `Deleted ${templateStylesDeleteResult.count} template style(s).`,
    );

    console.log(
      `Successfully deleted ${templatesDeleteResult.count} template(s).`,
    );
    console.log(
      'You can now run your migration to update the TemplateStyle schema.',
    );
  } catch (error) {
    console.error('Failed to delete templates:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Error deleting templates:', error);
  process.exit(1);
});
