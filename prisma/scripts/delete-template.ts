import 'dotenv/config';
// backend/prisma/delete-template.ts
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  const templateId = process.argv[2];

  if (!templateId) {
    console.error('Please provide a template ID.');
    process.exit(1);
  }

  try {
    await prisma.template.delete({
      where: { id: templateId },
    });
    console.log(`Template with ID "${templateId}" has been deleted.`);
  } catch (error) {
    console.error(`Failed to delete template with ID "${templateId}":`, error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
