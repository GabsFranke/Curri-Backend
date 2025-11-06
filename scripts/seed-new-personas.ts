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

  // Delete existing profile data to ensure clean state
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

  // Create profile about me
  await prisma.profileAboutMe.create({
    data: {
      auth0_user_id: user.auth0_user_id,
      name: persona.name.split(' ')[0] || persona.name,
      lastName: persona.name.split(' ').slice(1).join(' ') || '',
      location: persona.location,
      email: persona.email,
      phone: persona.phone,
      description: persona.summary,
      highlights: [],
      links: {
        create: [
          { key: 'LinkedIn', value: persona.linkedin },
          ...(persona.github ? [{ key: 'GitHub', value: persona.github }] : []),
          ...(persona.website
            ? [{ key: 'Website', value: persona.website }]
            : []),
        ],
      },
    },
  });
  console.log('  ✓ Personal info created');

  // Experience
  for (let i = 0; i < persona.experience.length; i++) {
    const exp = persona.experience[i];
    await prisma.profileExperience.create({
      data: {
        auth0_user_id: user.auth0_user_id,
        job_title: exp.position,
        company_name: exp.company,
        location: exp.location,
        start_date: new Date(exp.startDate),
        end_date: exp.endDate ? new Date(exp.endDate) : null,
        description: exp.description,
        highlights: exp.achievements,
        display_order: i,
      },
    });
  }
  console.log(`  ✓ ${persona.experience.length} experience entries created`);

  // Education
  for (let i = 0; i < persona.education.length; i++) {
    const edu = persona.education[i];
    await prisma.profileEducation.create({
      data: {
        auth0_user_id: user.auth0_user_id,
        institution_name: edu.institution,
        degree_name: edu.degree,
        field_of_study: edu.fieldOfStudy,
        start_date: new Date(edu.startDate),
        end_date: new Date(edu.endDate),
        highlights: edu.achievements || [],
        display_order: i,
      },
    });
  }
  console.log(`  ✓ ${persona.education.length} education entries created`);

  // Skills
  for (let i = 0; i < persona.skills.length; i++) {
    const skill = persona.skills[i];
    await prisma.profileSkill.create({
      data: {
        auth0_user_id: user.auth0_user_id,
        skill_name: skill.name,
        category: skill.category,
        proficiency: skill.proficiency,
        display_order: i,
      },
    });
  }
  console.log(`  ✓ ${persona.skills.length} skills created`);

  // Projects
  if (persona.projects && persona.projects.length > 0) {
    for (let i = 0; i < persona.projects.length; i++) {
      const project = persona.projects[i];
      await prisma.profileProject.create({
        data: {
          auth0_user_id: user.auth0_user_id,
          project_name: project.name,
          role: project.role,
          project_url: project.url,
          description: project.description,
          highlights: project.achievements || [],
          display_order: i,
        },
      });
    }
    console.log(`  ✓ ${persona.projects.length} projects created`);
  }

  // Certifications
  if (persona.certifications && persona.certifications.length > 0) {
    for (let i = 0; i < persona.certifications.length; i++) {
      const cert = persona.certifications[i];
      await prisma.profileCertification.create({
        data: {
          auth0_user_id: user.auth0_user_id,
          name: cert.name,
          issuing_organization: cert.issuer,
          issue_date: new Date(cert.issueDate),
          expiration_date: cert.expiryDate ? new Date(cert.expiryDate) : null,
          credential_id: cert.credentialId,
          display_order: i,
        },
      });
    }
    console.log(`  ✓ ${persona.certifications.length} certifications created`);
  }

  // Awards
  if (persona.awards && persona.awards.length > 0) {
    for (let i = 0; i < persona.awards.length; i++) {
      const award = persona.awards[i];
      await prisma.profileAward.create({
        data: {
          auth0_user_id: user.auth0_user_id,
          title: award.title,
          awarder: award.issuer,
          date: new Date(award.date),
          description: award.description,
          highlights: [],
          display_order: i,
        },
      });
    }
    console.log(`  ✓ ${persona.awards.length} awards created`);
  }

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
