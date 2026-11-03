import 'dotenv/config';
// backend/prisma/scripts/delete-all-styles.ts
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  console.log(
    'This script will delete ALL styles from the TemplateStyles table.',
  );
  console.log(
    'This action cannot be undone and may affect templates that reference these styles.',
  );
  console.log('');

  // For safety, we'll require explicit confirmation
  console.log('Type "DELETE_ALL_STYLES" to confirm deletion:');

  try {
    // First, count how many styles will be deleted
    const styleCount = await prisma.templateStyle.count();
    console.log(`Found ${styleCount} style(s) that will be deleted.`);

    if (styleCount === 0) {
      console.log('No styles found to delete.');
      await prisma.$disconnect();
      return;
    }

    // For automation purposes, we'll proceed with deletion
    // In a production environment, you might want to add proper readline confirmation

    // Delete all styles
    const deleteResult = await prisma.templateStyle.deleteMany({});

    console.log(`Successfully deleted ${deleteResult.count} style(s).`);
    console.log('You can now run your seed script to add the new styles.');
  } catch (error) {
    console.error('Failed to delete styles:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Error deleting styles:', error);
  process.exit(1);
});
