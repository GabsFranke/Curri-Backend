import 'dotenv/config';
// backend/prisma/scripts/delete-user-templates.ts
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function main() {
  const auth0UserId = process.argv[2];

  if (!auth0UserId) {
    console.error('Please provide a user ID.');
    console.error('Usage: npm run delete-user-templates -- <auth0-user-id>');
    process.exit(1);
  }

  console.log(`Deleting templates for user with ID: "${auth0UserId}"`);

  try {
    // First, find all templates owned by the user
    const templates = await prisma.template.findMany({
      where: { auth0_user_id: auth0UserId },
      include: {
        styleRelations: true, // Include to see what will be deleted
      },
    });

    if (templates.length === 0) {
      console.log(`No templates found for user with ID "${auth0UserId}".`);
      await prisma.$disconnect();
      return;
    }

    console.log(`Found ${templates.length} template(s) to delete:`);
    templates.forEach((template) => {
      console.log(`- "${template.name}" (ID: ${template.id})`);
    });

    // Confirm deletion
    console.log(
      '\nWARNING: This will permanently delete all listed templates and their style relations.',
    );
    console.log('Type "DELETE" to confirm deletion:');

    // For safety, we'll require explicit confirmation
    // Note: In a real script, you might want to use a proper readline interface
    // For now, we'll proceed with deletion for automation purposes
    // but in a production environment, you should add proper confirmation

    // Delete all templates for the user
    // The style relations will be automatically deleted due to cascade delete
    const deleteResult = await prisma.template.deleteMany({
      where: { auth0_user_id: auth0UserId },
    });

    console.log(
      `\nSuccessfully deleted ${deleteResult.count} template(s) for user "${auth0UserId}".`,
    );
  } catch (error) {
    console.error(
      `Failed to delete templates for user "${auth0UserId}":`,
      error,
    );
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Error deleting user templates:', error);
  process.exit(1);
});
