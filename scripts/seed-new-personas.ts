import 'dotenv/config';
/**
 * Seed demo users from demo-personas.json with full profile data.
 *
 * Two modes:
 *
 *   npm run seed:demo
 *     Local mode. Creates the demo users and their profiles using the database
 *     only, with deterministic synthetic subject IDs. Requires no Auth0 tenant
 *     and no credentials, so it works on a clean clone. Re-running it replaces
 *     the seeded profiles rather than duplicating them.
 *
 *   npm run seed:demo -- --auth0-id=<subject-id>
 *     Attaches one persona's profile to an account that already exists, which
 *     is how you populate your own logged-in user. It refuses to touch an
 *     account that already holds profile items unless --force is passed, so it
 *     cannot silently destroy real data.
 *
 *   npm run seed:new:personas
 *     Original mode. Also provisions the users in Auth0, so it needs Auth0
 *     Management API credentials and DEMO_USER_PASSWORD.
 *
 * Note that local mode seeds data, not the ability to sign in: authentication
 * is delegated to Auth0, so signing in as a seeded user still requires an
 * Auth0 tenant. Use --auth0-id to attach a seeded profile to a real account.
 */

import { PrismaClient, SectionType, CreatorType, ProfileItemStatus } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

const args = process.argv.slice(2);
const hasFlag = (name: string) => args.includes(`--${name}`);
const getOpt = (name: string): string | undefined => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

/**
 * Deterministic synthetic subject ID for a persona, so re-running the seed
 * targets the same rows instead of accumulating new users.
 */
const localSubjectId = (email: string) =>
  `auth0|demo-${email.split('@')[0].replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;

interface Auth0User {
  user_id: string;
  email: string;
  name: string;
}

interface DemoPersona {
  email: string;
  name: string;
  lastName: string;
  title: string;
  summary: string;
  phone: string;
  location: string;
  links: { key: string; value: string }[];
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
  if (persona.name || persona.lastName || persona.title || persona.summary || persona.phone || persona.location || persona.links?.length) {
    const aboutMeData = {
      name: persona.name || '',
      lastName: persona.lastName || '',
      email: persona.email || '',
      phone: persona.phone || '',
      location: persona.location || '',
      description: persona.summary || '',
      links: persona.links || [],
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

function loadPersonas(): DemoPersona[] {
  const jsonPath = path.join(__dirname, 'demo-personas.json');
  return JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as DemoPersona[];
}

/**
 * Seeds profiles straight into the database. No Auth0, no credentials.
 */
async function seedLocal() {
  const personas = loadPersonas();
  const targetId = getOpt('auth0-id');

  if (targetId) {
    // Attaching to a real account. Never clear what is already there.
    const existing = await prisma.profileItemVersion.count({
      where: { auth0_user_id: targetId },
    });
    if (existing > 0 && !hasFlag('force')) {
      console.error(
        `Refusing to seed: ${targetId} already has ${existing} profile items.\n` +
          `Seeding would add a second full profile alongside them. Pass --force ` +
          `if that is genuinely what you want.`,
      );
      process.exitCode = 1;
      return;
    }

    const wanted = getOpt('persona');
    const persona =
      personas.find((p) => p.email === wanted || p.name === wanted) ??
      personas.find((p) => (p.experience || []).length > 0);

    if (!persona) {
      console.error('No suitable persona found in demo-personas.json');
      process.exitCode = 1;
      return;
    }

    console.log(`Attaching persona "${persona.name}" to ${targetId}\n`);
    const items = await createProfileData(targetId, persona);
    console.log(`\nDone. ${items} profile items written to ${targetId}.`);
    return;
  }

  console.log('Seeding demo users locally (no Auth0 required)...\n');

  for (const persona of personas) {
    const subjectId = localSubjectId(persona.email);
    console.log(`${persona.name} <${persona.email}> as ${subjectId}`);

    // These subject IDs are synthetic and owned by this script, so clearing
    // them before reseeding keeps repeat runs idempotent.
    const removed = await prisma.profileItemVersion.deleteMany({
      where: { auth0_user_id: subjectId },
    });
    if (removed.count > 0) {
      console.log(`  cleared ${removed.count} previously seeded items`);
    }

    await upsertDatabaseUser(subjectId, persona);
  }

  console.log('\nSeeding complete. Seeded accounts:\n');
  for (const persona of loadPersonas()) {
    const filled = (persona.experience || []).length > 0;
    console.log(
      `  ${localSubjectId(persona.email).padEnd(34)} ${persona.email.padEnd(34)} ${
        filled ? 'filled profile' : 'empty profile'
      }`,
    );
  }
  console.log(
    '\nThese are database records. Signing in as them still requires an Auth0\n' +
      'tenant, since authentication is delegated. To populate an account you\n' +
      'can already sign in as, run with --auth0-id=<your subject id>.',
  );
}

async function main() {
  if (hasFlag('local') || getOpt('auth0-id')) {
    try {
      await seedLocal();
    } finally {
      await prisma.$disconnect();
    }
    return;
  }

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
