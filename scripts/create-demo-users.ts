import { PrismaClient } from '@prisma/client';
import axios from 'axios';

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

// Demo personas with rich, realistic data
const DEMO_PERSONAS: DemoPersona[] = [
  {
    email: 'alex.rivera.demo@curri.example.com',
    password: 'DemoPass123!',
    name: 'Alex Rivera',
    title: 'Senior Product Designer',
    summary:
      'Award-winning product designer with 8+ years of experience crafting user-centered digital experiences for Fortune 500 companies and high-growth startups. Specialized in design systems, user research, and cross-functional collaboration.',
    phone: '+1 (555) 123-4567',
    location: 'San Francisco, CA',
    linkedin: 'linkedin.com/in/alexrivera',
    github: 'github.com/alexrivera',
    website: 'alexrivera.design',
    experience: [
      {
        company: 'TechCorp',
        position: 'Lead Product Designer',
        location: 'San Francisco, CA',
        startDate: new Date('2021-03-01'),
        endDate: null,
        current: true,
        description:
          'Leading design for enterprise SaaS platform serving 50K+ users',
        achievements: [
          'Redesigned core product interface, increasing user engagement by 45% and reducing support tickets by 30%',
          'Established company-wide design system adopted by 6 product teams, reducing design-to-development time by 40%',
          'Led user research initiatives with 200+ participants, informing product roadmap decisions',
          'Mentored team of 4 junior designers, with 2 promoted to mid-level roles',
        ],
      },
      {
        company: 'StartupXYZ',
        position: 'Senior Product Designer',
        location: 'Remote',
        startDate: new Date('2018-06-01'),
        endDate: new Date('2021-02-28'),
        current: false,
        description:
          'Designed mobile-first experiences for fintech startup (acquired 2021)',
        achievements: [
          'Designed mobile app from 0 to 1, achieving 4.8★ rating with 100K+ downloads in first year',
          'Conducted 50+ user interviews and usability tests, iterating on designs based on feedback',
          'Collaborated with engineering team to implement design system in React Native',
          'Created interactive prototypes that secured $5M Series A funding',
        ],
      },
      {
        company: 'Digital Agency Co',
        position: 'Product Designer',
        location: 'New York, NY',
        startDate: new Date('2016-01-01'),
        endDate: new Date('2018-05-31'),
        current: false,
        description:
          'Designed digital products for diverse clients across e-commerce, healthcare, and education',
        achievements: [
          'Delivered 15+ client projects on time and within budget, maintaining 95% client satisfaction rate',
          'Designed e-commerce platform that increased client conversion rate by 28%',
          'Collaborated with developers to ensure pixel-perfect implementation of designs',
        ],
      },
    ],
    education: [
      {
        institution: 'California College of the Arts',
        degree: 'Bachelor of Fine Arts',
        fieldOfStudy: 'Interaction Design',
        location: 'San Francisco, CA',
        startDate: new Date('2012-09-01'),
        endDate: new Date('2016-05-31'),
        gpa: '3.8',
        achievements: [
          'Graduated Cum Laude',
          'Senior thesis project featured in AIGA Design Exhibition',
          'President of Design Student Association',
        ],
      },
    ],
    skills: [
      { name: 'Figma', category: 'Design Tools', proficiency: 'Expert' },
      { name: 'Sketch', category: 'Design Tools', proficiency: 'Advanced' },
      {
        name: 'Adobe Creative Suite',
        category: 'Design Tools',
        proficiency: 'Advanced',
      },
      { name: 'Prototyping', category: 'Design', proficiency: 'Expert' },
      { name: 'User Research', category: 'Research', proficiency: 'Expert' },
      {
        name: 'Usability Testing',
        category: 'Research',
        proficiency: 'Advanced',
      },
      { name: 'Design Systems', category: 'Design', proficiency: 'Expert' },
      { name: 'HTML/CSS', category: 'Technical', proficiency: 'Intermediate' },
      { name: 'React', category: 'Technical', proficiency: 'Beginner' },
      { name: 'Agile/Scrum', category: 'Methodology', proficiency: 'Advanced' },
    ],
    projects: [
      {
        name: 'OpenDesign System',
        description: 'Open-source design system for React applications',
        role: 'Creator & Maintainer',
        startDate: new Date('2020-01-01'),
        endDate: null,
        current: true,
        url: 'github.com/alexrivera/opendesign',
        technologies: ['React', 'TypeScript', 'Storybook', 'Figma'],
        achievements: [
          '2.5K+ GitHub stars',
          'Used by 50+ companies',
          'Featured in Smashing Magazine',
        ],
      },
    ],
    certifications: [
      {
        name: 'Google UX Design Professional Certificate',
        issuer: 'Google',
        issueDate: new Date('2021-08-01'),
        expiryDate: null,
        credentialId: 'GOOG-UX-2021-12345',
      },
      {
        name: 'Nielsen Norman Group UX Certification',
        issuer: 'Nielsen Norman Group',
        issueDate: new Date('2019-06-01'),
        expiryDate: null,
        credentialId: 'NNG-UX-2019-67890',
      },
    ],
    awards: [
      {
        title: 'Webby Award - Best User Experience',
        issuer: 'The Webby Awards',
        date: new Date('2022-05-01'),
        description:
          'Recognized for exceptional user experience design on TechCorp enterprise platform',
      },
      {
        title: 'AIGA Design Award',
        issuer: 'AIGA',
        date: new Date('2020-11-01'),
        description: 'Award for excellence in interaction design',
      },
    ],
  },
  {
    email: 'jordan.chen.demo@curri.example.com',
    password: 'DemoPass123!',
    name: 'Jordan Chen',
    title: 'Full Stack Software Engineer',
    summary:
      'Recent computer science graduate with strong foundation in full-stack development and passion for building scalable web applications. Experienced in modern JavaScript frameworks, cloud technologies, and agile development practices.',
    phone: '+1 (555) 234-5678',
    location: 'Austin, TX',
    linkedin: 'linkedin.com/in/jordanchen',
    github: 'github.com/jordanchen',
    experience: [
      {
        company: 'Tech Solutions Inc',
        position: 'Junior Software Engineer',
        location: 'Austin, TX',
        startDate: new Date('2023-07-01'),
        endDate: null,
        current: true,
        description:
          'Developing features for cloud-based project management platform',
        achievements: [
          'Built RESTful APIs serving 10K+ daily active users using Node.js and PostgreSQL',
          'Implemented real-time collaboration features using WebSockets, improving user engagement by 25%',
          'Reduced API response time by 40% through database query optimization and caching strategies',
          'Contributed to CI/CD pipeline improvements, reducing deployment time from 45 to 15 minutes',
        ],
      },
      {
        company: 'University Research Lab',
        position: 'Software Development Intern',
        location: 'Austin, TX',
        startDate: new Date('2022-06-01'),
        endDate: new Date('2023-05-31'),
        current: false,
        description:
          'Developed data visualization tools for climate research project',
        achievements: [
          'Created interactive data visualization dashboard using React and D3.js',
          'Processed and analyzed 1M+ data points from climate sensors',
          'Collaborated with researchers to translate requirements into technical solutions',
        ],
      },
    ],
    education: [
      {
        institution: 'University of Texas at Austin',
        degree: 'Bachelor of Science',
        fieldOfStudy: 'Computer Science',
        location: 'Austin, TX',
        startDate: new Date('2019-09-01'),
        endDate: new Date('2023-05-31'),
        gpa: '3.7',
        achievements: [
          "Dean's List (6 semesters)",
          'Relevant Coursework: Data Structures, Algorithms, Database Systems, Web Development, Cloud Computing',
          'Member of Association for Computing Machinery (ACM)',
        ],
      },
    ],
    skills: [
      { name: 'JavaScript', category: 'Programming', proficiency: 'Advanced' },
      { name: 'TypeScript', category: 'Programming', proficiency: 'Advanced' },
      { name: 'Python', category: 'Programming', proficiency: 'Intermediate' },
      { name: 'React', category: 'Frontend', proficiency: 'Advanced' },
      { name: 'Next.js', category: 'Frontend', proficiency: 'Intermediate' },
      { name: 'Node.js', category: 'Backend', proficiency: 'Advanced' },
      { name: 'Express', category: 'Backend', proficiency: 'Advanced' },
      { name: 'PostgreSQL', category: 'Database', proficiency: 'Intermediate' },
      { name: 'MongoDB', category: 'Database', proficiency: 'Intermediate' },
      { name: 'Git', category: 'Tools', proficiency: 'Advanced' },
      { name: 'Docker', category: 'DevOps', proficiency: 'Intermediate' },
      { name: 'AWS', category: 'Cloud', proficiency: 'Beginner' },
    ],
    projects: [
      {
        name: 'TaskFlow',
        description: 'Real-time collaborative task management application',
        role: 'Full Stack Developer',
        startDate: new Date('2023-01-01'),
        endDate: new Date('2023-05-31'),
        current: false,
        url: 'github.com/jordanchen/taskflow',
        technologies: ['React', 'Node.js', 'Socket.io', 'PostgreSQL', 'Docker'],
        achievements: [
          'Built full-stack application supporting real-time collaboration for teams',
          'Implemented JWT authentication and role-based access control',
          'Deployed on AWS using Docker containers',
        ],
      },
      {
        name: 'WeatherNow',
        description: 'Weather forecast application with location-based alerts',
        role: 'Frontend Developer',
        startDate: new Date('2022-09-01'),
        endDate: new Date('2022-12-31'),
        current: false,
        url: 'github.com/jordanchen/weathernow',
        technologies: [
          'React',
          'TypeScript',
          'OpenWeather API',
          'Tailwind CSS',
        ],
        achievements: [
          'Integrated third-party weather API with error handling and caching',
          'Implemented responsive design supporting mobile and desktop',
          '500+ GitHub stars',
        ],
      },
    ],
    certifications: [
      {
        name: 'AWS Certified Cloud Practitioner',
        issuer: 'Amazon Web Services',
        issueDate: new Date('2023-09-01'),
        expiryDate: new Date('2026-09-01'),
        credentialId: 'AWS-CCP-2023-54321',
      },
    ],
  },
  {
    email: 'sam.taylor.demo@curri.example.com',
    password: 'DemoPass123!',
    name: 'Sam Taylor',
    title: 'Product Manager & Technical Lead',
    summary:
      'Versatile professional with unique blend of technical expertise and business acumen. Transitioned from software engineering to product management, bringing 10+ years of experience building products from concept to scale. Skilled at bridging technical and business teams to deliver customer-focused solutions.',
    phone: '+1 (555) 345-6789',
    location: 'Seattle, WA',
    linkedin: 'linkedin.com/in/samtaylor',
    github: 'github.com/samtaylor',
    website: 'samtaylor.io',
    experience: [
      {
        company: 'CloudScale Inc',
        position: 'Senior Product Manager',
        location: 'Seattle, WA',
        startDate: new Date('2021-01-01'),
        endDate: null,
        current: true,
        description:
          'Leading product strategy for B2B SaaS platform with $50M ARR',
        achievements: [
          'Launched 3 major product features that increased customer retention by 35% and drove $12M in new revenue',
          'Built and managed product roadmap based on customer research with 500+ enterprise clients',
          'Led cross-functional team of 15 engineers, designers, and data analysts',
          'Reduced time-to-market by 40% through improved agile processes and stakeholder alignment',
          'Presented product vision to C-suite and board of directors, securing $20M investment',
        ],
      },
      {
        company: 'DataFlow Systems',
        position: 'Technical Product Manager',
        location: 'Seattle, WA',
        startDate: new Date('2019-03-01'),
        endDate: new Date('2020-12-31'),
        current: false,
        description:
          'Managed data analytics platform serving 200+ enterprise customers',
        achievements: [
          'Defined product requirements and technical specifications for machine learning features',
          'Collaborated with engineering to architect scalable solutions processing 10TB+ daily data',
          'Increased product adoption by 60% through improved onboarding and user education',
          'Managed $2M product budget and prioritized features based on ROI analysis',
        ],
      },
      {
        company: 'TechVentures',
        position: 'Senior Software Engineer',
        location: 'Portland, OR',
        startDate: new Date('2016-06-01'),
        endDate: new Date('2019-02-28'),
        current: false,
        description:
          'Full-stack engineer building microservices architecture for e-commerce platform',
        achievements: [
          'Architected and implemented microservices handling 1M+ daily transactions',
          'Led technical design reviews and mentored 5 junior engineers',
          'Reduced system latency by 50% through performance optimization and caching strategies',
          'Contributed to open-source projects with 5K+ combined GitHub stars',
        ],
      },
      {
        company: 'StartupLabs',
        position: 'Software Engineer',
        location: 'Portland, OR',
        startDate: new Date('2014-01-01'),
        endDate: new Date('2016-05-31'),
        current: false,
        description:
          'Early engineer at mobile app startup (acquired by TechVentures)',
        achievements: [
          'Built iOS and Android apps from scratch using React Native',
          'Implemented RESTful APIs and database architecture',
          'Grew user base from 0 to 100K users in 18 months',
        ],
      },
    ],
    education: [
      {
        institution: 'University of Washington',
        degree: 'Bachelor of Science',
        fieldOfStudy: 'Computer Science',
        location: 'Seattle, WA',
        startDate: new Date('2010-09-01'),
        endDate: new Date('2014-05-31'),
        gpa: '3.6',
        achievements: [
          'Minor in Business Administration',
          'Capstone project: Built recommendation engine for local businesses',
          'Teaching Assistant for Data Structures course',
        ],
      },
    ],
    skills: [
      {
        name: 'Product Strategy',
        category: 'Product Management',
        proficiency: 'Expert',
      },
      {
        name: 'Roadmap Planning',
        category: 'Product Management',
        proficiency: 'Expert',
      },
      {
        name: 'User Research',
        category: 'Product Management',
        proficiency: 'Advanced',
      },
      { name: 'Data Analysis', category: 'Analytics', proficiency: 'Advanced' },
      { name: 'SQL', category: 'Technical', proficiency: 'Advanced' },
      { name: 'Python', category: 'Programming', proficiency: 'Advanced' },
      { name: 'JavaScript', category: 'Programming', proficiency: 'Advanced' },
      { name: 'React', category: 'Frontend', proficiency: 'Intermediate' },
      { name: 'Node.js', category: 'Backend', proficiency: 'Advanced' },
      { name: 'AWS', category: 'Cloud', proficiency: 'Advanced' },
      { name: 'Docker', category: 'DevOps', proficiency: 'Intermediate' },
      { name: 'Agile/Scrum', category: 'Methodology', proficiency: 'Expert' },
      { name: 'Jira', category: 'Tools', proficiency: 'Expert' },
      { name: 'Figma', category: 'Design Tools', proficiency: 'Intermediate' },
    ],
    projects: [
      {
        name: 'PM Toolkit',
        description:
          'Open-source collection of product management templates and frameworks',
        role: 'Creator',
        startDate: new Date('2022-01-01'),
        endDate: null,
        current: true,
        url: 'github.com/samtaylor/pm-toolkit',
        technologies: ['Notion', 'Miro', 'Figma'],
        achievements: [
          '10K+ downloads',
          'Featured in Product Hunt top 10',
          'Used by PMs at Google, Amazon, and Microsoft',
        ],
      },
    ],
    certifications: [
      {
        name: 'Certified Scrum Product Owner (CSPO)',
        issuer: 'Scrum Alliance',
        issueDate: new Date('2020-03-01'),
        expiryDate: null,
        credentialId: 'CSPO-2020-98765',
      },
      {
        name: 'AWS Certified Solutions Architect',
        issuer: 'Amazon Web Services',
        issueDate: new Date('2018-11-01'),
        expiryDate: new Date('2027-11-01'),
        credentialId: 'AWS-SAA-2018-11223',
      },
      {
        name: 'Product Management Certificate',
        issuer: 'Product School',
        issueDate: new Date('2019-01-01'),
        expiryDate: null,
        credentialId: 'PS-PM-2019-44556',
      },
    ],
    awards: [
      {
        title: 'Product Leader of the Year',
        issuer: 'CloudScale Inc',
        date: new Date('2023-12-01'),
        description:
          'Recognized for exceptional product leadership and revenue impact',
      },
    ],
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
        start_date: exp.startDate,
        end_date: exp.endDate,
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
        start_date: edu.startDate,
        end_date: edu.endDate,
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
  if (persona.projects) {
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
  if (persona.certifications) {
    for (let i = 0; i < persona.certifications.length; i++) {
      const cert = persona.certifications[i];
      await prisma.profileCertification.create({
        data: {
          auth0_user_id: user.auth0_user_id,
          name: cert.name,
          issuing_organization: cert.issuer,
          issue_date: cert.issueDate,
          expiration_date: cert.expiryDate,
          credential_id: cert.credentialId,
          display_order: i,
        },
      });
    }
    console.log(`  ✓ ${persona.certifications.length} certifications created`);
  }

  // Awards
  if (persona.awards) {
    for (let i = 0; i < persona.awards.length; i++) {
      const award = persona.awards[i];
      await prisma.profileAward.create({
        data: {
          auth0_user_id: user.auth0_user_id,
          title: award.title,
          awarder: award.issuer,
          date: award.date,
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
  console.log('🚀 Creating demo users for marketing materials...\n');

  try {
    // Get Auth0 Management API token
    console.log('Getting Auth0 Management API token...');
    const token = await getAuth0ManagementToken();
    console.log('✓ Token obtained\n');

    for (const persona of DEMO_PERSONAS) {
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
        console.log(`   Balance: $10.00`);
      } catch (error: any) {
        console.error(`  ❌ Error processing ${persona.email}:`, error.message);
        if (error.response?.data) {
          console.error('  Details:', error.response.data);
        }
      }
    }

    console.log('\n\n🎉 Demo user creation complete!');
    console.log('\n📋 Login Credentials:');
    DEMO_PERSONAS.forEach((persona) => {
      console.log(`\n${persona.name}:`);
      console.log(`  Email: ${persona.email}`);
      console.log(`  Password: ${persona.password}`);
      console.log(`  Balance: $10.00 (purchased credits)`);
      console.log(`  Profile: Full (experience, education, skills, etc.)`);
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
