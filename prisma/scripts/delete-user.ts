import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

async function deleteUser(email: string) {
  try {
    console.log(`Looking for user with email: ${email}`);

    const user = await prisma.appUser.findUnique({
      where: { email },
    });

    if (!user) {
      console.log(`❌ User not found: ${email}`);
      return;
    }

    console.log(`Found user: ${user.email} (Auth0 ID: ${user.auth0_user_id})`);
    console.log(`Deleting user record...`);

    // Just delete the user - Prisma will handle cascading deletes based on schema
    await prisma.appUser.delete({
      where: { email },
    });

    console.log(`✅ Successfully deleted user: ${email}`);
    console.log(`⚠️  Remember to also delete this user from Auth0 Dashboard!`);
  } catch (error) {
    console.error('❌ Error deleting user:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

// Get email from command line argument
const email = process.argv[2];

if (!email) {
  console.error('Usage: npm run delete:user <email>');
  console.error('Example: npm run delete:user test@example.com');
  process.exit(1);
}

deleteUser(email);
