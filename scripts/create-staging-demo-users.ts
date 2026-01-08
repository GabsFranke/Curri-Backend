import { PrismaClient, TransactionType } from '@prisma/client';
import axios from 'axios';

const prisma = new PrismaClient();

interface Auth0User {
  user_id: string;
  email: string;
  name: string;
}

interface StagingDemoUser {
  email: string;
  password: string;
  name: string;
}

// Simple demo users with fake emails and empty profiles
const STAGING_DEMO_USERS: StagingDemoUser[] = [
  {
    email: 'gabriel@curri.demo',
    password: 'CurriDemo123!',
    name: 'Gabriel',
  },
  {
    email: 'german@curri.demo',
    password: 'CurriDemo123!',
    name: 'German',
  },
  {
    email: 'matias@curri.demo',
    password: 'CurriDemo123!',
    name: 'Matias',
  },
  {
    email: 'anses@curri.demo',
    password: 'CurriDemo123!',
    name: 'Anses',
  },
  {
    email: 'ayleen@curri.demo',
    password: 'CurriDemo123!',
    name: 'Ayleen',
  },
  {
    email: 'mila@curri.demo',
    password: 'CurriDemo123!',
    name: 'Mila',
  },
  {
    email: 'neyen@curri.demo',
    password: 'CurriDemo123!',
    name: 'Neyen',
  },
  {
    email: 'blas@curri.demo',
    password: 'CurriDemo123!',
    name: 'Blas',
  },
  {
    email: 'barca@curri.demo',
    password: 'CurriDemo123!',
    name: 'Barca',
  },
  {
    email: 'fabri@curri.demo',
    password: 'CurriDemo123!',
    name: 'Fabri',
  },
  {
    email: 'noio@curri.demo',
    password: 'CurriDemo123!',
    name: 'Noio',
  },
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

async function getAuth0UserByEmail(
  token: string,
  email: string,
): Promise<Auth0User | null> {
  const domain = process.env.AUTH0_DOMAIN;

  try {
    const response = await axios.get(
      `https://${domain}/api/v2/users-by-email`,
      {
        params: { email },
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    return response.data.length > 0 ? response.data[0] : null;
  } catch (error) {
    return null;
  }
}

async function createAuth0User(
  token: string,
  email: string,
  password: string,
  name: string,
): Promise<Auth0User> {
  const domain = process.env.AUTH0_DOMAIN;

  const response = await axios.post(
    `https://${domain}/api/v2/users`,
    {
      email,
      password,
      name,
      connection: 'Username-Password-Authentication',
      email_verified: true,
      app_metadata: { demo_user: true, staging: true },
      user_metadata: { created_for: 'staging_testing' },
    },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    },
  );

  return response.data;
}

async function createDatabaseUserWithCredits(
  auth0UserId: string,
  user: StagingDemoUser,
) {
  console.log(`Creating database user for ${user.email}...`);

  // Create user with $10 in purchased credits (1000 cents)
  const INITIAL_CREDITS_CENTS = 1000; // $10.00

  const dbUser = await prisma.appUser.upsert({
    where: { auth0_user_id: auth0UserId },
    update: {
      email: user.email,
      balance_usd_cents: INITIAL_CREDITS_CENTS,
      purchased_balance_usd_cents: INITIAL_CREDITS_CENTS,
      subscription_balance_usd_cents: 0,
    },
    create: {
      auth0_user_id: auth0UserId,
      email: user.email,
      balance_usd_cents: INITIAL_CREDITS_CENTS,
      purchased_balance_usd_cents: INITIAL_CREDITS_CENTS,
      subscription_balance_usd_cents: 0,
    },
  });

  console.log(`  ✓ User created with ID: ${dbUser.auth0_user_id}`);
  console.log(
    `  ✓ Balance: $${(Number(dbUser.balance_usd_cents) / 100).toFixed(2)}`,
  );

  // Create transaction record for the initial credit purchase
  await prisma.transaction.create({
    data: {
      auth0_user_id: dbUser.auth0_user_id,
      type: TransactionType.PURCHASE,
      amount_cents: INITIAL_CREDITS_CENTS,
      balance_after_cents: INITIAL_CREDITS_CENTS,
      description: 'Initial staging demo credits',
      metadata: {
        source: 'staging_seed_script',
        note: 'Demo user initial balance',
      },
    },
  });

  console.log(`  ✓ Transaction record created`);

  // Create empty profile structure (just the about_me record with minimal data)
  await prisma.profileAboutMe.upsert({
    where: { auth0_user_id: dbUser.auth0_user_id },
    update: {
      name: user.name.split(' ')[0] || user.name,
      lastName: user.name.split(' ').slice(1).join(' ') || '',
      email: user.email,
      location: null,
      phone: null,
      description: null,
      highlights: [],
    },
    create: {
      auth0_user_id: dbUser.auth0_user_id,
      name: user.name.split(' ')[0] || user.name,
      lastName: user.name.split(' ').slice(1).join(' ') || '',
      email: user.email,
      location: null,
      phone: null,
      description: null,
      highlights: [],
    },
  });

  console.log(`  ✓ Empty profile created`);

  return dbUser;
}

async function main() {
  console.log('🚀 Creating staging demo users with $10 credits...\n');

  try {
    // Get Auth0 Management API token
    console.log('Getting Auth0 Management API token...');
    const token = await getAuth0ManagementToken();
    console.log('✓ Token obtained\n');

    const createdUsers: Array<{
      name: string;
      email: string;
      password: string;
    }> = [];

    for (const user of STAGING_DEMO_USERS) {
      console.log(`\n📝 Creating demo user: ${user.name} (${user.email})`);

      try {
        let auth0User: Auth0User;

        // Check if user already exists in Auth0
        console.log('Checking if Auth0 user exists...');
        const existingUser = await getAuth0UserByEmail(token, user.email);

        if (existingUser) {
          console.log(`  ✓ Auth0 user already exists: ${existingUser.user_id}`);
          auth0User = existingUser;
        } else {
          // Create Auth0 user
          console.log('Creating Auth0 user...');
          auth0User = await createAuth0User(
            token,
            user.email,
            user.password,
            user.name,
          );
          console.log(`  ✓ Auth0 user created: ${auth0User.user_id}`);
        }

        // Create database user with $10 credits and empty profile
        await createDatabaseUserWithCredits(auth0User.user_id, user);

        createdUsers.push({
          name: user.name,
          email: user.email,
          password: user.password,
        });

        console.log(`\n✅ ${user.name} processed successfully!`);
      } catch (error: any) {
        console.error(`  ❌ Error processing ${user.email}:`, error.message);
        if (error.response?.data) {
          console.error('  Details:', error.response.data);
        }
      }
    }

    console.log('\n\n🎉 Staging demo user creation complete!');
    console.log('\n📋 Login Credentials:');
    console.log('='.repeat(60));
    createdUsers.forEach((user) => {
      console.log(`\n${user.name}:`);
      console.log(`  Email: ${user.email}`);
      console.log(`  Password: ${user.password}`);
      console.log(`  Balance: $10.00 (purchased credits)`);
      console.log(`  Profile: Empty (ready for testing)`);
    });
    console.log('\n' + '='.repeat(60));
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
