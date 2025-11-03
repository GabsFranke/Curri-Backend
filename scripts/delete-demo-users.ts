import { PrismaClient } from '@prisma/client';
import axios from 'axios';

const prisma = new PrismaClient();

const DEMO_EMAILS = [
  'alex.rivera.demo@curri.example.com',
  'jordan.chen.demo@curri.example.com',
  'sam.taylor.demo@curri.example.com',
];

async function getAuth0ManagementToken(): Promise<string> {
  const domain = process.env.AUTH0_DOMAIN;
  const clientId = process.env.AUTH0_MANAGEMENT_CLIENT_ID;
  const clientSecret = process.env.AUTH0_MANAGEMENT_CLIENT_SECRET;
  const audience = process.env.AUTH0_MANAGEMENT_AUDIENCE;

  if (!domain || !clientId || !clientSecret || !audience) {
    throw new Error(
      'Missing Auth0 Management API credentials. Please set AUTH0_DOMAIN, AUTH0_MANAGEMENT_CLIENT_ID, AUTH0_MANAGEMENT_CLIENT_SECRET, and AUTH0_MANAGEMENT_AUDIENCE in .env',
    );
  }

  const response = await axios.post(`https://${domain}/oauth/token`, {
    client_id: clientId,
    client_secret: clientSecret,
    audience: audience,
    grant_type: 'client_credentials',
  });

  return response.data.access_token;
}

async function deleteAuth0User(token: string, email: string): Promise<void> {
  const domain = process.env.AUTH0_DOMAIN;

  // First, search for the user by email
  const searchResponse = await axios.get(
    `https://${domain}/api/v2/users-by-email`,
    {
      params: { email },
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );

  if (searchResponse.data.length === 0) {
    console.log(`  ⚠️  User ${email} not found in Auth0`);
    return;
  }

  const userId = searchResponse.data[0].user_id;

  // Delete the user
  await axios.delete(`https://${domain}/api/v2/users/${encodeURIComponent(userId)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  console.log(`  ✓ Deleted from Auth0: ${userId}`);
}

async function deleteDatabaseUser(email: string): Promise<void> {
  const user = await prisma.appUser.findUnique({
    where: { email },
  });

  if (!user) {
    console.log(`  ⚠️  User ${email} not found in database`);
    return;
  }

  // Delete all related data (Prisma will handle most cascading deletes based on schema)
  // But we'll explicitly delete some to be safe
  await prisma.profileAboutMe.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.profileExperience.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.profileEducation.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.profileSkill.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.profileProject.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.profileCertification.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.profileAward.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.chatSession.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.cvMetadata.deleteMany({
    where: { auth0_user_id: user.auth0_user_id },
  });

  await prisma.appUser.delete({
    where: { auth0_user_id: user.auth0_user_id },
  });

  console.log(`  ✓ Deleted from database: ${user.auth0_user_id}`);
}

async function main() {
  console.log('🗑️  Deleting demo users...\n');

  try {
    // Get Auth0 Management API token
    console.log('Getting Auth0 Management API token...');
    const token = await getAuth0ManagementToken();
    console.log('✓ Token obtained\n');

    for (const email of DEMO_EMAILS) {
      console.log(`\nDeleting: ${email}`);

      try {
        // Delete from Auth0
        await deleteAuth0User(token, email);

        // Delete from database
        await deleteDatabaseUser(email);

        console.log(`✅ ${email} deleted successfully`);
      } catch (error: any) {
        console.error(`❌ Error deleting ${email}:`, error.message);
        if (error.response?.data) {
          console.error('Details:', error.response.data);
        }
      }
    }

    console.log('\n\n🎉 Demo user deletion complete!');
  } catch (error: any) {
    console.error('\n❌ Fatal error:', error.message);
    if (error.response?.data) {
      console.error('Details:', error.response.data);
    }
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
