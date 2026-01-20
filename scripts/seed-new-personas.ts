/**
 * Seed new demo users from demo-personas.json
 * This script loads personas from JSON and creates them in the database with full profile data
 */

import { PrismaClient, SectionType, CreatorType, ProfileItemStatus } from '@prisma/client';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

const prisma = new PrismaClient();

interface Auth0User {
  user_id: string;
  email: string;
  name: string;
}

interface DemoPersona {
  email: string;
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
      app_metadata: { demo_user: true, staging: true },
      user_metadata: { created_for: 'staging_media_content' },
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

async function createProfileData(auth0UserId: string, persona: DemoPersona) {
  console.log(`Creating profile data for ${persona.email}...`);

  let itemsCreated = 0;

  // Helper to generate canonical_id
  const generateCanonicalId = (sectionType: SectionType) => {
    return `${sectionType.toLowerCase()}_${auth0UserId}_${randomUUID()}`;
  };

  // Create About Me section if data exists
  if (persona.title || persona.summary || persona.phone || persona.location || persona.linkedin) {
    const aboutMeData = {
      full_name: persona.name,
      professional_title: persona.title || '',
      professional_summary: persona.summary || '',
      phone: persona.phone || '',
      location: persona.location || '',
      linkedin_url: persona.linkedin || '',
      github_url: persona.github || '',
      website_url: persona.website || '',
    };

    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.ABOUT_ME),
        section_type: SectionType.ABOUT_ME,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: aboutMeData,
      },
    });
    itemsCreated++;
    console.log(`  ✓ Created About Me section`);
  }

  // Create Experience items
  for (const exp of persona.experience || []) {
    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.EXPERIENCE),
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: exp,
      },
    });
    itemsCreated++;
  }
  if (persona.experience?.length) {
    console.log(`  ✓ Created ${persona.experience.length} experience items`);
  }

  // Create Education items
  for (const edu of persona.education || []) {
    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.EDUCATION),
        section_type: SectionType.EDUCATION,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: edu,
      },
    });
    itemsCreated++;
  }
  if (persona.education?.length) {
    console.log(`  ✓ Created ${persona.education.length} education items`);
  }

  // Create Skills items
  for (const skill of persona.skills || []) {
    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.SKILLS),
        section_type: SectionType.SKILLS,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: skill,
      },
    });
    itemsCreated++;
  }
  if (persona.skills?.length) {
    console.log(`  ✓ Created ${persona.skills.length} skill items`);
  }

  // Create Projects items
  for (const project of persona.projects || []) {
    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.PROJECTS),
        section_type: SectionType.PROJECTS,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: project,
      },
    });
    itemsCreated++;
  }
  if (persona.projects?.length) {
    console.log(`  ✓ Created ${persona.projects.length} project items`);
  }

  // Create Certifications items
  for (const cert of persona.certifications || []) {
    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.CERTIFICATIONS),
        section_type: SectionType.CERTIFICATIONS,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: cert,
      },
    });
    itemsCreated++;
  }
  if (persona.certifications?.length) {
    console.log(`  ✓ Created ${persona.certifications.length} certification items`);
  }

  // Create Awards items
  for (const award of persona.awards || []) {
    await prisma.profileItemVersion.create({
      data: {
        auth0_user_id: auth0UserId,
        canonical_id: generateCanonicalId(SectionType.AWARDS),
        section_type: SectionType.AWARDS,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data: award,
      },
    });
    itemsCreated++;
  }
  if (persona.awards?.length) {
    console.log(`  ✓ Created ${persona.awards.length} award items`);
  }

  console.log(`  ✓ Total profile items created: ${itemsCreated}`);
  return itemsCreated;
}

async function upsertDatabaseUser(auth0UserId: string, persona: DemoPersona) {
  console.log(`Upserting database user for ${persona.email}...`);

  // Initial credits: $10.00 (1000 cents)
  const INITIAL_CREDITS_CENTS = 1000;

  // Upsert user with $10 in purchased credits
  const user = await prisma.appUser.upsert({
    where: { auth0_user_id: auth0UserId },
    update: {
      email: persona.email,
      balance_usd_cents: INITIAL_CREDITS_CENTS,
      purchased_balance_usd_cents: INITIAL_CREDITS_CENTS,
      subscription_balance_usd_cents: 0,
    },
    create: {
      auth0_user_id: auth0UserId,
      email: persona.email,
      balance_usd_cents: INITIAL_CREDITS_CENTS,
      purchased_balance_usd_cents: INITIAL_CREDITS_CENTS,
      subscription_balance_usd_cents: 0,
    },
  });

  console.log(`  ✓ User upserted with ID: ${user.auth0_user_id}`);
  console.log(`  ✓ Balance: $${(Number(user.balance_usd_cents) / 100).toFixed(2)}`);

  // Create transaction record for the initial credit purchase
  await prisma.transaction.create({
    data: {
      auth0_user_id: user.auth0_user_id,
      type: 'PURCHASE',
      amount_cents: INITIAL_CREDITS_CENTS,
      balance_after_cents: INITIAL_CREDITS_CENTS,
      description: 'Initial demo user credits',
      metadata: {
        source: 'demo_seed_script',
        note: 'Demo user initial balance for staging',
      },
    },
  });
  console.log(`  ✓ Transaction record created`);

  // Create profile data
  const itemsCreated = await createProfileData(auth0UserId, persona);

  return { user, itemsCreated };
}

async function main() {
  console.log('🚀 Seeding new demo users from demo-personas.json...\n');

  try {
    // Get demo password from environment
    const demoPassword = process.env.DEMO_USER_PASSWORD;
    if (!demoPassword) {
      throw new Error('DEMO_USER_PASSWORD environment variable is required');
    }
    console.log('✓ Demo password loaded from environment\n');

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
            demoPassword,
            persona.name,
          );
          console.log(`  ✓ Auth0 user created: ${auth0User.user_id}`);
        }

        // Upsert database user and profile (always runs)
        const { itemsCreated } = await upsertDatabaseUser(auth0User.user_id, persona);

        console.log(`\n✅ ${persona.name} processed successfully!`);
        console.log(`   Email: ${persona.email}`);
        console.log(`   Password: ${demoPassword}`);
        console.log(`   Balance: $10.00`);
        console.log(`   Profile items: ${itemsCreated}`);
      } catch (error: any) {
        console.error(`  ❌ Error processing ${persona.email}:`, error.message);
        if (error.response?.data) {
          console.error('  Details:', error.response.data);
        }
      }
    }

    console.log('\n\n🎉 Demo user seeding complete!');
    console.log('\n📋 Login Credentials:');
    console.log(`Password (all users): ${demoPassword}`);
    personas.forEach((persona) => {
      console.log(`\n${persona.name}:`);
      console.log(`  Email: ${persona.email}`);
      console.log(`  Balance: $10.00 (purchased credits)`);
      console.log(`  Profile: ${persona.experience.length > 0 ? 'Filled' : 'Empty'}`);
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
