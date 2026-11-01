import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';
import * as dotenv from 'dotenv';
import * as path from 'path';

// Load environment variables from backend/.env
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function deleteUserProfileVersions() {
  const auth0UserId = process.env.DEV_USER_AUTH0_ID;

  if (!auth0UserId) {
    console.error('❌ DEV_USER_AUTH0_ID not found in .env file');
    process.exit(1);
  }

  console.log(`🗑️  Deleting all profile version data for user: ${auth0UserId}`);

  try {
    // Delete from ProfileItemVersionArchive
    const archivedCount = await prisma.profileItemVersionArchive.deleteMany({
      where: {
        auth0_user_id: auth0UserId,
      },
    });
    console.log(`✅ Deleted ${archivedCount.count} archived profile versions`);

    // Delete from ProfileItemVersion
    const versionsCount = await prisma.profileItemVersion.deleteMany({
      where: {
        auth0_user_id: auth0UserId,
      },
    });
    console.log(`✅ Deleted ${versionsCount.count} profile versions`);

    console.log('✨ All profile version data deleted successfully');
  } catch (error) {
    console.error('❌ Error deleting profile versions:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

deleteUserProfileVersions()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
