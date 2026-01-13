/**
 * Seed new demo users from demo-personas.json
 * This script loads personas from JSON and creates them in the database
 */

import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

interface Auth0User {
  user_id: string;
  email: string;
  name: string;
}

interface DemoPersona {
  email: string;
  password: string;
  name: string;
  title: string;
  summary: string;
  phone: string;
  location: string;
  linkedin: string;
  github?: string;
  website?: string;
  experience: any[];
  education: any[];
  skills: any[];
  projects?: any[];
  certifications?: any[];
  awards?: any[];
}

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
      app_metadata: { demo_user: true },
      user_metadata: { created_for: 'marketing_materials' },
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

async function upsertDatabaseUser(auth0UserId: string, persona: DemoPersona) {
  console.log(`Upserting database user for ${persona.email}...`);

  // Upsert user
  const user = await prisma.appUser.upsert({
    where: { auth0_user_id: auth0UserId },
    update: {
      email: persona.email,
    },
    create: {
      auth0_user_id: auth0UserId,
      email: persona.email,
      balance_usd_cents: 0,
    },
  });

  console.log(`  ✓ User upserted with ID: ${user.auth0_user_id}`);

  // Profile creation removed - now using ProfileVersionService system
  console.log(`  ℹ️  Profile data should be created via ProfileVersionService`);

  return user;
}

async function main() {
  console.log('🚀 Seeding new demo users from demo-personas.json...\n');

  try {
    // Load personas from JSON file
    const jsonPath = path.join(__dirname, 'demo-personas.json');
    const jsonContent = fs.readFileSync(jsonPath, 'utf-8');
    const personas: DemoPersona[] = JSON.parse(jsonContent);

    console.log(`Found ${personas.length} personas in JSON file\n`);

    // Get Auth0 Management API token
    console.log('Getting Auth0 Management API token...');
    const token = await getAuth0ManagementToken();
    console.log('✓ Token obtained\n');

    for (const persona of personas) {
      console.log(
        `\n📝 Creating demo user: ${persona.name} (${persona.email})`,
      );

      try {
        let auth0User: Auth0User;

        // Check if user already exists in Auth0
        console.log('Checking if Auth0 user exists...');
        const existingUser = await getAuth0UserByEmail(token, persona.email);

        if (existingUser) {
          console.log(`  ✓ Auth0 user already exists: ${existingUser.user_id}`);
          auth0User = existingUser;
        } else {
          // Create Auth0 user
          console.log('Creating Auth0 user...');
          auth0User = await createAuth0User(
            token,
            persona.email,
            persona.password,
            persona.name,
          );
          console.log(`  ✓ Auth0 user created: ${auth0User.user_id}`);
        }

        // Upsert database user and profile (always runs)
        await upsertDatabaseUser(auth0User.user_id, persona);

        console.log(`\n✅ ${persona.name} processed successfully!`);
        console.log(`   Email: ${persona.email}`);
        console.log(`   Password: ${persona.password}`);
      } catch (error: any) {
        console.error(`  ❌ Error processing ${persona.email}:`, error.message);
        if (error.response?.data) {
          console.error('  Details:', error.response.data);
        }
      }
    }

    console.log('\n\n🎉 Demo user seeding complete!');
    console.log('\n📋 Login Credentials:');
    personas.forEach((persona) => {
      console.log(`\n${persona.name}:`);
      console.log(`  Email: ${persona.email}`);
      console.log(`  Password: ${persona.password}`);
    });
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
