import 'dotenv/config';
/**
 * Seeds one showcase account for screenshots of the app: Maya Patel's
 * profile from demo-personas.json, four CVs in four templates, eight job
 * applications across the board, a Jobs For You search with the fixture
 * postings (two of them saved, all scored: seed-showcase-matches.ts),
 * three finished chat conversations (seed-showcase-chats.ts) and the usage
 * charges of those chats and scores. No LLM, network or job site call:
 * everything is written straight to the database, in one transaction.
 *
 * The chat panel opens a new empty chat on a fresh page load; it shows a
 * seeded conversation once it is opened from History (blog-agent's
 * shot.mjs --login opens the newest one).
 *
 *   npm run seed:showcase -- --auth0-id=<sub>   (default auth0|demo-showcase)
 *
 * Run `npx prisma db seed` first: the CVs use its templates.
 *
 * Idempotent: every row it writes has an id or key derived from the account
 * and is rewritten on the next run (the profile items and the history of
 * each application are replaced); rows it did not write are left alone.
 * Dates are relative to the run, so the account always reads as recent.
 *
 * The account it creates has its consent given and the $10 starting
 * balance of seed:demo (with its purchase transaction); every run marks the
 * tutorial completed, so no dialog covers the app. An account that already
 * exists keeps its email, balances and consent.
 *
 * Unless --force is passed, it refuses an existing account it did not
 * create (no showcase credit transaction), such as a real user's, and, like
 * `seed:demo -- --auth0-id`, one holding profile items it did not write.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  CreatorType,
  CvApplicationPriority,
  CvApplicationStage,
  CvApplicationStatus,
  CvStatus,
  Prisma,
  PrismaClient,
  ProfileItemStatus,
  SectionType,
  TransactionType,
} from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';
import {
  CvPreviewContentSchema,
  type CvPreviewContentType,
} from '../src/agent/schemas/cv-preview-content.schema';
import { nextApplicationStage } from '../src/cv/cv-application-stage.util';
import { cvSeniority } from '../src/cv/cv-seniority.util';
import { JOBS_FOR_YOU_SOURCE } from '../src/cv/dto/applications.dto';
import { MATCH_CHARGE_DESCRIPTION } from '../src/jobs/dashboard/core/jobs-dashboard.constants';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../src/jobs/shared/matching/match-judge.reply';
import { profileFingerprint } from '../src/jobs/shared/matching/profile-input';
import { listingToPostingData } from '../src/jobs/shared/postings/posting.mapper';
import { FIXTURE_JOBS } from '../src/jobs/shared/providers/fixture-jobs.data';
import { FIXTURE_SOURCE } from '../src/jobs/shared/providers/fixture.provider';
import { toMatchTier } from '../src/jobs/types/job-search.types';
import { chatRows, showcaseChats } from './seed-showcase-chats';
import { MATCHES } from './seed-showcase-matches';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

const args = process.argv.slice(2);
const hasFlag = (name: string) => args.includes(`--${name}`);
const getOpt = (name: string): string | undefined => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

const DEFAULT_AUTH0_ID = 'auth0|demo-showcase';
const PERSONA_EMAIL = 'maya.demo@curri.demo';
/** The starting balance seed:demo gives: $10.00 of purchased credits. */
const INITIAL_CREDITS_CENTS = 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const daysAgo = (days: number) => new Date(NOW - days * DAY_MS);
const hoursAgo = (hours: number) => new Date(NOW - hours * 60 * 60 * 1000);

/**
 * A UUID made from the account and a name: the same row on every run. It
 * has the version 5 layout, so routes that validate UUIDs accept it.
 */
function stableId(...parts: string[]): string {
  const hex = createHash('sha256')
    .update(['curri-showcase', ...parts].join('\u0000'))
    .digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The fields of demo-personas.json this script reads. */
interface DemoPersona {
  email: string;
  name: string;
  lastName: string;
  summary: string;
  phone: string;
  location: string;
  links: { key: string; value: string }[];
  experience: Prisma.InputJsonObject[];
  education: Prisma.InputJsonObject[];
  skills: Prisma.InputJsonObject[];
  projects?: Prisma.InputJsonObject[];
  certifications?: Prisma.InputJsonObject[];
  awards?: Prisma.InputJsonObject[];
}

function loadPersona(): DemoPersona {
  const personas = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'demo-personas.json'), 'utf-8'),
  ) as DemoPersona[];
  const persona = personas.find((p) => p.email === PERSONA_EMAIL);
  if (!persona) {
    throw new Error(`${PERSONA_EMAIL} is not in demo-personas.json`);
  }
  return persona;
}

/** An AppUser email unique to the account (the persona's belongs to seed:demo's user). */
const showcaseEmail = (auth0UserId: string) =>
  `${auth0UserId.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}@showcase.curri.demo`;

/** The persona's About Me item, from its contact fields. */
const aboutMe = (persona: DemoPersona): Prisma.InputJsonObject => ({
  name: persona.name,
  lastName: persona.lastName,
  email: persona.email,
  phone: persona.phone,
  location: persona.location,
  description: persona.summary,
  links: persona.links,
});

/**
 * The persona's profile items, one ACTIVE version each, written as
 * seed-new-personas.ts writes them (About Me from the persona's contact
 * fields, the other sections item by item). Canonical ids and version ids
 * are stable, so a run first removes every version of them.
 */
function profileItems(auth0UserId: string, persona: DemoPersona) {
  const sections: [SectionType, Prisma.InputJsonObject[]][] = [
    [SectionType.ABOUT_ME, [aboutMe(persona)]],
    [SectionType.EXPERIENCE, persona.experience],
    [SectionType.EDUCATION, persona.education],
    [SectionType.SKILLS, persona.skills],
    [SectionType.PROJECTS, persona.projects ?? []],
    [SectionType.CERTIFICATIONS, persona.certifications ?? []],
    [SectionType.AWARDS, persona.awards ?? []],
  ];
  return sections.flatMap(([section, items]) =>
    items.map((data, index) => {
      const canonicalId = `${section.toLowerCase()}_${auth0UserId}_${stableId(auth0UserId, 'profile', section, String(index))}`;
      return {
        id: stableId(canonicalId, 'version-1'),
        auth0_user_id: auth0UserId,
        canonical_id: canonicalId,
        section_type: section,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.IMPORT,
        user_approved: true,
        user_edited: false,
        data,
      };
    }),
  );
}

// ---------------------------------------------------------------------------
// CVs
// ---------------------------------------------------------------------------

const SECTION_TITLES = {
  about_me: { title: 'About Me' },
  summary: { title: 'Summary' },
  experience: { title: 'Experience' },
  education: { title: 'Education' },
  projects: { title: 'Projects' },
  skills: { title: 'Skills' },
  certifications: { title: 'Certifications' },
  awards: { title: 'Awards' },
  publications: { title: 'Publications' },
  volunteer_experience: { title: 'Volunteer Experience' },
  languages: { title: 'Languages' },
};

/** Every section visible, as a new CV starts. */
const ALL_SECTIONS_VISIBLE = Object.fromEntries(
  Object.keys(SECTION_TITLES).map((key) => [key, true]),
);

const MAYA_ABOUT = {
  full_name: 'Maya Patel',
  email: PERSONA_EMAIL,
  phone: '+1 (555) 987-6543',
  address: 'Brooklyn, NY',
  links: [
    { key: 'LinkedIn', value: 'linkedin.com/in/mayapatel' },
    { key: 'GitHub', value: 'github.com/mayapatel' },
    { key: 'Portfolio', value: 'mayapatel.dev' },
  ],
};

const EDUCATION: CvPreviewContentType['education'] = [
  {
    id: 'edu-1',
    institution_name: 'TechStart Coding Bootcamp',
    degree_name: 'Certificate',
    field_of_study: 'Full Stack Web Development',
    start_date: '2023-03-01',
    end_date: '2023-07-31',
    description:
      'Graduated with honors after 500+ hours of instruction and practice.',
  },
  {
    id: 'edu-2',
    institution_name: 'New York University',
    degree_name: 'Bachelor of Arts',
    field_of_study: 'Graphic Design',
    start_date: '2018-09-01',
    end_date: '2022-05-31',
    description:
      "Minor in Digital Media. Dean's List (4 semesters). President of Design Club (2021-2022).",
  },
];

const CERTIFICATIONS: CvPreviewContentType['certifications'] = [
  {
    id: 'cert-1',
    name: 'JavaScript Algorithms and Data Structures',
    issuing_organization: 'freeCodeCamp',
    credential_id: 'FCC-JS-2023-MP456',
    date_obtained: '2023-04-01',
  },
  {
    id: 'cert-2',
    name: 'Responsive Web Design Certification',
    issuing_organization: 'freeCodeCamp',
    credential_id: 'FCC-RWD-2023-MP789',
    date_obtained: '2023-02-01',
  },
];

const ARTCONNECT = {
  id: 'proj-1',
  project_name: 'ArtConnect',
  role: 'Frontend Developer',
  project_url: 'github.com/mayapatel/artconnect',
  start_date: '2023-06-01',
  end_date: '2023-07-31',
  technologies_used: ['React', 'TypeScript', 'Tailwind CSS', 'Firebase'],
};

const PORTFOLIO = {
  id: 'proj-2',
  project_name: 'Personal Portfolio',
  role: 'Creator',
  project_url: 'mayapatel.dev',
  technologies_used: ['React', 'Next.js', 'Framer Motion', 'CSS Modules'],
};

/** A CV the seed writes: its row fields and its content. */
interface ShowcaseCv {
  key: string;
  cvName: string;
  templateKey: string;
  status: CvStatus;
  jobTitle: string;
  company: string | null;
  /** The fixture posting it was tailored to, if any. */
  fixtureId: string | null;
  isFavorite: boolean;
  tags: string[];
  createdDaysAgo: number;
  content: CvPreviewContentType;
}

const CVS: ShowcaseCv[] = [
  {
    key: 'frontend',
    cvName: 'Frontend Developer',
    templateKey: 'modern-professional',
    status: CvStatus.FINALIZED,
    jobTitle: 'Frontend Developer',
    company: null,
    fixtureId: null,
    isFavorite: true,
    tags: ['react', 'general'],
    createdDaysAgo: 40,
    content: {
      about_me: { ...MAYA_ABOUT, target_job_title: 'Frontend Developer' },
      summary:
        'Frontend developer with 1.5 years of professional experience building responsive, accessible web applications in React and TypeScript. Turns Figma designs into production interfaces with close attention to detail, performance and WCAG 2.1 AA accessibility. Background in graphic design, so I work comfortably with designers and care about how the result feels to use.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Junior Frontend Developer',
          company_name: 'Digital Studio Co',
          location: 'Brooklyn, NY',
          start_date: '2023-08-01',
          end_date: 'Present',
          description:
            'Build responsive web applications for small business clients with React and TypeScript.',
          highlights: [
            'Delivered 5+ client websites from Figma designs with 95% design accuracy',
            'Cut page load times by 30% through image optimization and lazy loading',
            'Brought client sites to WCAG 2.1 AA compliance',
            'Built a reusable component library now shared by 3 client projects',
            'Improved code quality by 25% through regular code reviews with senior developers',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Frontend Development Intern',
          company_name: 'TechStart Bootcamp',
          location: 'Remote',
          start_date: '2023-03-01',
          end_date: '2023-07-31',
          description:
            'Completed an intensive 16-week frontend program built around hands-on projects.',
          highlights: [
            'Built 8 portfolio projects, including an e-commerce site and a task manager',
            'Graduated in the top 10% of the cohort with a 98% assignment completion rate',
            'Shipped the capstone project with a team of 4 using Agile practices',
          ],
        },
      ],
      education: EDUCATION,
      projects: [
        {
          ...ARTCONNECT,
          description:
            'Social platform connecting local artists with galleries and buyers.',
          highlights: [
            'Built the responsive gallery view with infinite scroll',
            'Implemented authentication and profile management',
            'Reached a 95+ Lighthouse performance score',
          ],
        },
        {
          ...PORTFOLIO,
          description:
            'Interactive portfolio showcasing design and development work.',
          highlights: [
            'Featured on CSS Design Awards',
            '1,000+ monthly visitors',
            'Fully accessible (WCAG 2.1 AA)',
          ],
        },
      ],
      skills: {
        categorized: [
          {
            id: 'skills-1',
            category_name: 'Languages',
            skill_list: ['JavaScript', 'TypeScript', 'HTML5', 'CSS3'],
          },
          {
            id: 'skills-2',
            category_name: 'Frameworks and styling',
            skill_list: ['React', 'Next.js', 'Tailwind CSS', 'Sass/SCSS'],
          },
          {
            id: 'skills-3',
            category_name: 'Practices',
            skill_list: [
              'Responsive Design',
              'Web Accessibility',
              'REST APIs',
              'Git',
            ],
          },
          { id: 'skills-4', category_name: 'Design', skill_list: ['Figma'] },
        ],
      },
      certifications: CERTIFICATIONS,
      awards: [],
      publications: [],
      volunteer_experience: [],
      languages: [],
    },
  },
  {
    key: 'oakvane',
    cvName: 'Oakvane Learning - Junior Frontend Developer',
    templateKey: 'classic-harmony',
    status: CvStatus.FINALIZED,
    jobTitle: 'Junior Frontend Developer',
    company: 'Oakvane Learning',
    fixtureId: 'fx-03',
    isFavorite: false,
    tags: ['edtech'],
    createdDaysAgo: 22,
    content: {
      about_me: {
        ...MAYA_ABOUT,
        target_job_title: 'Junior Frontend Developer',
      },
      summary:
        'Junior frontend developer with 1.5 years of professional React and TypeScript experience and a bootcamp background built on pair programming and code review. I enjoy fixing the bugs users report, writing tests for new components, and making interfaces that work for every learner, including keyboard and screen reader users.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Junior Frontend Developer',
          company_name: 'Digital Studio Co',
          location: 'Brooklyn, NY',
          start_date: '2023-08-01',
          end_date: 'Present',
          description:
            'Build and maintain React and TypeScript applications for small business clients.',
          highlights: [
            'Brought client sites to WCAG 2.1 AA compliance, from keyboard navigation to color contrast',
            'Built a reusable component library now shared by 3 client projects',
            'Fix client-reported bugs and add tests for the components I touch',
            'Learn through weekly code reviews with senior developers',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Frontend Development Intern',
          company_name: 'TechStart Bootcamp',
          location: 'Remote',
          start_date: '2023-03-01',
          end_date: '2023-07-31',
          description:
            'Completed a 16-week frontend program taught through pair programming.',
          highlights: [
            'Built 8 projects in JavaScript, HTML, CSS and React',
            'Received the "Most Improved Developer" award',
            'Shipped the capstone project with a team of 4 using Agile practices',
          ],
        },
      ],
      education: EDUCATION,
      projects: [
        {
          ...ARTCONNECT,
          description:
            'Capstone project: a social platform for local artists, built with a team of 4.',
          highlights: [
            'Built the responsive gallery view with infinite scroll',
            'Reached a 95+ Lighthouse performance score',
          ],
        },
      ],
      skills: {
        categorized: [
          {
            id: 'skills-1',
            category_name: 'Frontend',
            skill_list: [
              'JavaScript',
              'TypeScript',
              'React',
              'HTML5',
              'CSS3',
              'Responsive Design',
            ],
          },
          {
            id: 'skills-2',
            category_name: 'Quality',
            skill_list: ['Web Accessibility', 'Code Review'],
          },
          {
            id: 'skills-3',
            category_name: 'Tools',
            skill_list: ['Git', 'Figma'],
          },
        ],
      },
      certifications: CERTIFICATIONS,
      awards: [
        {
          id: 'award-1',
          name: 'Most Improved Developer',
          awarding_body: 'TechStart Bootcamp',
          date_awarded: '2023-07-31',
        },
      ],
      publications: [],
      volunteer_experience: [],
      languages: [],
    },
  },
  {
    key: 'cobaltune',
    cvName: 'Cobaltune Media - UI Engineer',
    templateKey: 'ats-modern',
    status: CvStatus.FINALIZED,
    jobTitle: 'UI Engineer, Design Systems',
    company: 'Cobaltune Media',
    fixtureId: 'fx-04',
    isFavorite: false,
    tags: ['design systems'],
    createdDaysAgo: 4,
    content: {
      about_me: {
        ...MAYA_ABOUT,
        target_job_title: 'UI Engineer, Design Systems',
      },
      summary:
        'Frontend developer with a graphic design degree who builds and maintains component libraries. Strong in CSS layout, custom properties and responsive design, with React and TypeScript experience and a track record of accessible interfaces (WCAG 2.1 AA). I work from Figma and speak the language of designers and engineers alike.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Junior Frontend Developer',
          company_name: 'Digital Studio Co',
          location: 'Brooklyn, NY',
          start_date: '2023-08-01',
          end_date: 'Present',
          description:
            'Build client interfaces in React and TypeScript from Figma designs.',
          highlights: [
            'Created the reusable component library shared by 3 client projects',
            'Implemented designs with 95% accuracy, partnering with designers on spacing and type',
            'Made every component keyboard accessible and WCAG 2.1 AA compliant',
            'Cut page load times by 30% with image optimization and lazy loading',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Frontend Development Intern',
          company_name: 'TechStart Bootcamp',
          location: 'Remote',
          start_date: '2023-03-01',
          end_date: '2023-07-31',
          description:
            'Completed a 16-week frontend program built around projects.',
          highlights: [
            'Built 8 projects with React, modern CSS and Sass',
            'Graduated in the top 10% of the cohort',
          ],
        },
      ],
      education: [EDUCATION[1], EDUCATION[0]],
      projects: [
        {
          ...PORTFOLIO,
          description:
            'Portfolio site with a small design system of its own: tokens, motion and accessible components.',
          highlights: [
            'Featured on CSS Design Awards',
            'Fully accessible (WCAG 2.1 AA)',
          ],
        },
      ],
      skills: {
        summary_text:
          'Component libraries, CSS architecture and accessible UI.',
        categorized: [
          {
            id: 'skills-1',
            category_name: 'UI engineering',
            skill_list: [
              'CSS3',
              'Sass/SCSS',
              'Tailwind CSS',
              'Responsive Design',
              'Web Accessibility',
            ],
          },
          {
            id: 'skills-2',
            category_name: 'Frameworks',
            skill_list: ['React', 'TypeScript', 'Next.js'],
          },
          {
            id: 'skills-3',
            category_name: 'Design',
            skill_list: ['Figma', 'Graphic Design'],
          },
        ],
      },
      certifications: [CERTIFICATIONS[1]],
      awards: [],
      publications: [],
      volunteer_experience: [],
      languages: [],
    },
  },
  {
    key: 'sablewind',
    cvName: 'Sablewind Games - Full Stack Developer',
    templateKey: 'corporate-creative-fusion',
    status: CvStatus.DRAFT,
    jobTitle: 'Full Stack Developer',
    company: 'Sablewind Games',
    fixtureId: 'fx-12',
    isFavorite: false,
    tags: ['full stack'],
    createdDaysAgo: 2,
    content: {
      about_me: { ...MAYA_ABOUT, target_job_title: 'Full Stack Developer' },
      summary:
        'Frontend-focused developer growing into full stack work, with professional React and TypeScript experience and bootcamp training across the stack. Built Next.js and Firebase projects end to end, from data model to deployed UI.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Junior Frontend Developer',
          company_name: 'Digital Studio Co',
          location: 'Brooklyn, NY',
          start_date: '2023-08-01',
          end_date: 'Present',
          description:
            'Build client web applications in React and TypeScript, connected to REST APIs.',
          highlights: [
            'Delivered 5+ client websites from design to launch',
            'Cut page load times by 30% through image optimization and lazy loading',
          ],
        },
      ],
      education: EDUCATION,
      projects: [
        {
          ...PORTFOLIO,
          description: 'Portfolio site built with Next.js.',
          highlights: ['1,000+ monthly visitors'],
        },
      ],
      skills: {
        categorized: [
          {
            id: 'skills-1',
            category_name: 'Stack',
            skill_list: ['TypeScript', 'React', 'Next.js', 'REST APIs'],
          },
        ],
      },
      certifications: [],
      awards: [],
      publications: [],
      volunteer_experience: [],
      languages: [],
    },
  },
];

// ---------------------------------------------------------------------------
// Jobs For You and applications
// ---------------------------------------------------------------------------

const SEARCH_QUERIES = ['frontend developer', 'react'];
const SAVED_SEARCH_NAME = 'Frontend roles';

/**
 * The fixture postings the seeded search found, in its order, with the
 * account's state of each. `foundDaysAgo` 0 = found by that search ("New").
 */
const FOUND_JOBS: {
  fixtureId: string;
  foundDaysAgo: number;
  seen?: boolean;
  savedDaysAgo?: number;
  tailoredCvKey?: string;
}[] = [
  { fixtureId: 'fx-11', foundDaysAgo: 0 },
  { fixtureId: 'fx-01', foundDaysAgo: 0, savedDaysAgo: 0 },
  { fixtureId: 'fx-04', foundDaysAgo: 4, seen: true },
  {
    fixtureId: 'fx-12',
    foundDaysAgo: 7,
    seen: true,
    savedDaysAgo: 6,
    tailoredCvKey: 'sablewind',
  },
  { fixtureId: 'fx-02', foundDaysAgo: 9, seen: true },
  { fixtureId: 'fx-14', foundDaysAgo: 15, seen: true },
  { fixtureId: 'fx-13', foundDaysAgo: 18 },
  { fixtureId: 'fx-03', foundDaysAgo: 22, seen: true },
  { fixtureId: 'fx-05', foundDaysAgo: 26, seen: true },
  { fixtureId: 'fx-06', foundDaysAgo: 26 },
];

/** One status change: to `status`, `daysAgo` days ago. */
type Step = [CvApplicationStatus, number];

/**
 * An application the seed writes. With `fixtureId` it was made from that
 * Jobs For You posting (company, title and URL are the posting's).
 */
interface ShowcaseApplication {
  key: string;
  fixtureId?: string;
  company?: string;
  jobTitle?: string;
  url?: string;
  cvKey?: string;
  source?: string;
  /** From the application (APPLIED) to the current status. */
  steps: Step[];
  followUpDaysFromNow?: number;
  priority?: CvApplicationPriority;
  contact?: string;
  notes?: string;
}

const { APPLIED, INTERVIEWING, OFFER, REJECTED, WITHDRAWN } =
  CvApplicationStatus;

const APPLICATIONS: ShowcaseApplication[] = [
  {
    key: 'oakvane',
    fixtureId: 'fx-03',
    cvKey: 'oakvane',
    steps: [
      [APPLIED, 21],
      [INTERVIEWING, 8],
    ],
    priority: CvApplicationPriority.HIGH,
    contact: 'Dana Whitfield, Engineering Manager',
    notes:
      'Technical interview on Thursday: React components and accessibility.',
  },
  {
    key: 'cobaltune',
    fixtureId: 'fx-04',
    cvKey: 'cobaltune',
    steps: [[APPLIED, 3]],
    followUpDaysFromNow: 0,
    priority: CvApplicationPriority.MEDIUM,
    notes: 'Send the Storybook link from the portfolio when following up.',
  },
  {
    key: 'velloria',
    fixtureId: 'fx-02',
    cvKey: 'frontend',
    steps: [
      [APPLIED, 8],
      [INTERVIEWING, 5],
      [OFFER, 1],
    ],
    priority: CvApplicationPriority.HIGH,
    contact: 'Jonas Albrecht, Head of Frontend',
    notes: 'Offer received. Reply by Friday.',
  },
  {
    key: 'glimmerstack',
    fixtureId: 'fx-14',
    cvKey: 'frontend',
    steps: [
      [APPLIED, 14],
      [REJECTED, 6],
    ],
    notes: 'They are looking for more years of experience.',
  },
  {
    key: 'kestrelbyte',
    fixtureId: 'fx-11',
    cvKey: 'frontend',
    steps: [[APPLIED, 0]],
  },
  {
    key: 'lumenfield',
    company: 'Lumenfield Studio',
    jobTitle: 'Frontend Developer',
    url: 'https://careers.example.com/lumenfield-studio/frontend-developer',
    cvKey: 'frontend',
    source: 'Company website',
    steps: [[APPLIED, 25]],
  },
  {
    key: 'copperleaf',
    company: 'Copperleaf Apps',
    jobTitle: 'React Developer',
    url: 'https://jobs.example.org/copperleaf-apps/react-developer',
    source: 'Referral',
    steps: [[APPLIED, 6]],
    followUpDaysFromNow: -2,
    priority: CvApplicationPriority.MEDIUM,
    contact: 'Priya Shah (referral)',
  },
  {
    key: 'brightmoor',
    company: 'Brightmoor Digital',
    jobTitle: 'Frontend Developer',
    url: 'https://careers.example.net/brightmoor-digital/frontend-developer',
    cvKey: 'frontend',
    source: 'Company website',
    steps: [
      [APPLIED, 34],
      [INTERVIEWING, 27],
      [WITHDRAWN, 18],
    ],
    notes: 'Withdrew after the second interview: the role moved to on-site.',
  },
];

// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

/** The purchase that marks an account this script created. */
const creditsKey = (auth0UserId: string) =>
  `showcase-initial-credits:${auth0UserId}`;

/**
 * Creates the account with its balance, consent and purchase transaction;
 * an existing one only gets the tutorial marked completed. Returns whether
 * it created the account.
 */
async function seedUser(tx: Tx, auth0UserId: string): Promise<boolean> {
  const existing = await tx.appUser.findUnique({
    where: { auth0_user_id: auth0UserId },
    select: { preferences: true },
  });
  const preferences = {
    ...((existing?.preferences as Prisma.JsonObject | null) ?? {}),
    tutorial: { currentStep: 'complete' },
  };
  if (existing) {
    await tx.appUser.update({
      where: { auth0_user_id: auth0UserId },
      data: { preferences },
    });
    return false;
  }

  await tx.appUser.create({
    data: {
      auth0_user_id: auth0UserId,
      email: showcaseEmail(auth0UserId),
      balance_usd_cents: INITIAL_CREDITS_CENTS,
      purchased_balance_usd_cents: INITIAL_CREDITS_CENTS,
      subscription_balance_usd_cents: 0,
      terms_accepted_at: daysAgo(45),
      privacy_accepted_at: daysAgo(45),
      preferences,
    },
  });
  await tx.transaction.create({
    data: {
      auth0_user_id: auth0UserId,
      idempotency_key: creditsKey(auth0UserId),
      type: TransactionType.PURCHASE,
      amount_cents: INITIAL_CREDITS_CENTS,
      balance_after_cents: INITIAL_CREDITS_CENTS,
      description: 'Initial demo user credits',
      metadata: { source: 'showcase_seed_script' },
      // When the account was made, before any usage.
      created_at: daysAgo(45),
    },
  });
  return true;
}

async function seedProfile(
  tx: Tx,
  items: ReturnType<typeof profileItems>,
): Promise<void> {
  await tx.profileItemVersion.deleteMany({
    where: { canonical_id: { in: items.map((item) => item.canonical_id) } },
  });
  await tx.profileItemVersion.createMany({ data: items });
}

/** A seeded posting: its id and the content hash its scores are recorded under. */
interface SeededPosting {
  id: string;
  content_hash: string;
}

/** The fixture postings, as the fixture provider returns them now, by fixture id. */
async function seedPostings(tx: Tx): Promise<Map<string, SeededPosting>> {
  const wanted = new Set([
    ...FOUND_JOBS.map((job) => job.fixtureId),
    ...APPLICATIONS.flatMap((app) => (app.fixtureId ? [app.fixtureId] : [])),
  ]);
  const postings = new Map<string, SeededPosting>();
  for (const job of FIXTURE_JOBS.filter((fixture) => wanted.has(fixture.id))) {
    const data = listingToPostingData(
      {
        id: job.id,
        title: job.title,
        company: job.company,
        description: job.description,
        url: job.url,
        location: job.location,
        isRemote: job.isRemote,
        employmentType: job.employmentType,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        salaryCurrency: job.salaryCurrency,
        postedDate: daysAgo(job.postedDaysAgo),
        source: FIXTURE_SOURCE,
      },
      new Date(NOW),
    );
    if (!data) {
      throw new Error(`Fixture ${job.id} has no source or id`);
    }
    const posting = await tx.jobPosting.upsert({
      where: {
        source_external_id: { source: data.source, external_id: job.id },
      },
      update: data,
      create: data,
      select: { id: true, content_hash: true },
    });
    postings.set(job.id, posting);
  }
  return postings;
}

async function seedCvs(
  tx: Tx,
  auth0UserId: string,
): Promise<Map<string, string>> {
  const templates = await tx.template.findMany({
    where: { seed_key: { in: CVS.map((cv) => cv.templateKey) } },
    select: { id: true, seed_key: true },
  });
  const templateIds = new Map(templates.map((t) => [t.seed_key, t.id]));

  const ids = new Map<string, string>();
  // Oldest first, so the newest CV is also the last updated.
  for (const cv of [...CVS].sort(
    (a, b) => b.createdDaysAgo - a.createdDaysAgo,
  )) {
    const templateId = templateIds.get(cv.templateKey);
    if (!templateId) {
      throw new Error(
        `Template ${cv.templateKey} not found: run npx prisma db seed first`,
      );
    }
    const fixture = FIXTURE_JOBS.find((job) => job.id === cv.fixtureId);
    const id = stableId(auth0UserId, 'cv', cv.key);
    const fields = {
      auth0_user_id: auth0UserId,
      cv_name: cv.cvName,
      status: cv.status,
      template_id: templateId,
      job_title: cv.jobTitle,
      seniority: cvSeniority(cv.jobTitle),
      company_name: cv.company,
      job_post_url: fixture?.url ?? null,
      job_description: fixture?.description ?? null,
      preview_content: CvPreviewContentSchema.parse(
        cv.content,
      ) as Prisma.InputJsonObject,
      section_visibility: ALL_SECTIONS_VISIBLE,
      section_metadata: SECTION_TITLES,
      style_overrides: {},
      is_favorite: cv.isFavorite,
      tags: cv.tags,
      created_at: daysAgo(cv.createdDaysAgo),
    };
    await tx.cvMetadata.upsert({
      where: { id },
      update: fields,
      create: { id, ...fields },
    });
    ids.set(cv.key, id);
  }
  return ids;
}

/**
 * The search run, the account's state of each posting it found with its
 * match score, the draft search and the saved search. The scores are
 * current: recorded under the posting's content hash, the profile's
 * fingerprint and this scorer version, a minute after the run. Returns
 * when they were scored.
 */
async function seedJobs(
  tx: Tx,
  auth0UserId: string,
  postings: Map<string, SeededPosting>,
  cvIds: Map<string, string>,
): Promise<Date> {
  const runId = stableId(auth0UserId, 'search-run');
  const startedAt = hoursAgo(2);
  const finishedAt = new Date(startedAt.getTime() + 40_000);
  const scoredAt = new Date(finishedAt.getTime() + 60_000);
  const activeVersions = await tx.profileItemVersion.findMany({
    where: { auth0_user_id: auth0UserId, status: ProfileItemStatus.ACTIVE },
    select: { id: true },
  });
  const fingerprint = profileFingerprint(activeVersions.map((v) => v.id));
  const run = {
    auth0_user_id: auth0UserId,
    status: 'completed',
    queries: SEARCH_QUERIES,
    filters: {},
    locations: [],
    provider_calls: SEARCH_QUERIES.length,
    postings_found: FOUND_JOBS.length,
    new_postings: FOUND_JOBS.filter((job) => job.foundDaysAgo === 0).length,
    failures: [],
    error: null,
    started_at: startedAt,
    finished_at: finishedAt,
    // The newest run: view "all" shows its jobs.
    created_at: new Date(NOW),
  };
  await tx.jobSearchRun.upsert({
    where: { id: runId },
    update: run,
    create: { id: runId, ...run },
  });

  const applied = new Map(
    APPLICATIONS.flatMap((app) =>
      app.fixtureId ? [[app.fixtureId, daysAgo(app.steps[0][1])] as const] : [],
    ),
  );
  for (const [rank, job] of FOUND_JOBS.entries()) {
    const posting = postings.get(job.fixtureId) as SeededPosting;
    const postingId = posting.id;
    const match = MATCHES[job.fixtureId];
    if (!match) {
      throw new Error(`No match score for fixture ${job.fixtureId}`);
    }
    const state = {
      first_found_at:
        job.foundDaysAgo === 0 ? startedAt : daysAgo(job.foundDaysAgo),
      last_found_at: finishedAt,
      last_run_id: runId,
      relevance_rank: rank,
      seen_at: job.seen ? daysAgo(Math.max(job.foundDaysAgo - 1, 0)) : null,
      saved_at:
        job.savedDaysAgo === undefined
          ? null
          : hoursAgo(job.savedDaysAgo * 24 + 1),
      hidden_at: null,
      applied_at: applied.get(job.fixtureId) ?? null,
      tailored_cv_id: job.tailoredCvKey
        ? (cvIds.get(job.tailoredCvKey) ?? null)
        : null,
      match_overall: match.overall,
      match_tier: toMatchTier(match.overall),
      match_score: {
        version: MATCH_SCORE_VERSION,
        model: 'claude-sonnet-5-5',
        ...match,
      } as Prisma.InputJsonObject,
      match_scored_at: scoredAt,
      match_profile_fingerprint: fingerprint,
      match_content_hash: posting.content_hash,
      match_scorer_version: MATCH_SCORER_VERSION,
    };
    await tx.userJobState.upsert({
      where: {
        auth0_user_id_posting_id: {
          auth0_user_id: auth0UserId,
          posting_id: postingId,
        },
      },
      update: state,
      create: { auth0_user_id: auth0UserId, posting_id: postingId, ...state },
    });
  }

  const draft = {
    draft_queries: SEARCH_QUERIES,
    draft_filters: {},
    draft_sort: 'found',
    draft_locations: [],
  };
  await tx.jobsUserSettings.upsert({
    where: { auth0_user_id: auth0UserId },
    update: draft,
    create: { auth0_user_id: auth0UserId, ...draft },
  });

  const savedSearch = {
    queries: SEARCH_QUERIES,
    filters: {},
    sort: 'found',
    locations: [],
  };
  await tx.savedJobSearch.upsert({
    where: {
      auth0_user_id_name: {
        auth0_user_id: auth0UserId,
        name: SAVED_SEARCH_NAME,
      },
    },
    update: savedSearch,
    create: {
      auth0_user_id: auth0UserId,
      name: SAVED_SEARCH_NAME,
      ...savedSearch,
    },
  });
  return scoredAt;
}

async function seedApplications(
  tx: Tx,
  auth0UserId: string,
  postings: Map<string, SeededPosting>,
  cvIds: Map<string, string>,
): Promise<void> {
  for (const app of APPLICATIONS) {
    const id = stableId(auth0UserId, 'application', app.key);
    const fixture = FIXTURE_JOBS.find((job) => job.id === app.fixtureId);
    const status = app.steps[app.steps.length - 1][0];
    const stage = app.steps.reduce<CvApplicationStage>(
      (previous, [next]) => nextApplicationStage(next, previous),
      CvApplicationStage.APPLIED,
    );
    const lastChange = daysAgo(app.steps[app.steps.length - 1][1]);
    const fields = {
      auth0_user_id: auth0UserId,
      cv_metadata_id: app.cvKey ? (cvIds.get(app.cvKey) ?? null) : null,
      posting_id: app.fixtureId
        ? (postings.get(app.fixtureId)?.id ?? null)
        : null,
      company_name: fixture?.company ?? (app.company as string),
      job_title: fixture?.title ?? app.jobTitle ?? null,
      application_date: daysAgo(app.steps[0][1]),
      status,
      stage,
      notes: app.notes ?? null,
      application_url: fixture?.url ?? app.url ?? null,
      contact_person: app.contact ?? null,
      follow_up_date:
        app.followUpDaysFromNow === undefined
          ? null
          : daysAgo(-app.followUpDaysFromNow),
      priority: app.priority ?? null,
      source: app.source ?? (fixture ? JOBS_FOR_YOU_SOURCE : null),
      created_at: daysAgo(app.steps[0][1]),
      // When it last changed, which the "no reply" reminder reads.
      updated_at: lastChange,
    };
    await tx.cvApplication.upsert({
      where: { id },
      update: fields,
      create: { id, ...fields },
    });

    await tx.cvApplicationEvent.deleteMany({ where: { application_id: id } });
    await tx.cvApplicationEvent.createMany({
      data: app.steps.map(([toStatus, days], index) => ({
        id: stableId(id, 'event', String(index)),
        application_id: id,
        from_status: index === 0 ? null : app.steps[index - 1][0],
        to_status: toStatus,
        created_at: daysAgo(days),
      })),
    });
  }

  // Each CV counts the applications sent with it, the seeded ones and any other.
  for (const cvId of cvIds.values()) {
    const count = await tx.cvApplication.count({
      where: { cv_metadata_id: cvId },
    });
    await tx.cvMetadata.update({
      where: { id: cvId },
      data: { application_count: count },
    });
  }
}

/** A usage charge the seed writes, as a DEDUCTION. */
interface UsageCharge {
  key: string;
  at: Date;
  costCents: number;
  description: string;
  sessionId: string | null;
  metadata: Prisma.InputJsonObject;
}

/**
 * The chat conversations of seed-showcase-chats.ts: each session is
 * rewritten with its messages and todos, and the CV a conversation made
 * is linked to it. Returns what each turn cost.
 */
async function seedChats(
  tx: Tx,
  auth0UserId: string,
  persona: DemoPersona,
  cvIds: Map<string, string>,
): Promise<UsageCharge[]> {
  const templates = await tx.template.findMany({
    where: { seed_key: { not: null } },
    select: { id: true, name: true, description: true },
    orderBy: { name: 'asc' },
  });
  const content = (key: string) =>
    (CVS.find((cv) => cv.key === key) as ShowcaseCv).content;
  const chats = showcaseChats({
    cvIds,
    templates,
    frontendCv: content('frontend'),
    cobaltuneCv: content('cobaltune'),
    persona: {
      about: aboutMe(persona),
      experience: persona.experience,
      education: persona.education,
      skills: persona.skills,
      projects: persona.projects ?? [],
      certifications: persona.certifications ?? [],
    },
  });

  const charges: UsageCharge[] = [];
  for (const chat of chats) {
    const sessionId = stableId(auth0UserId, 'chat', chat.key);
    const startedAt = daysAgo(chat.daysAgo);
    const rows = chatRows(chat, sessionId, auth0UserId, startedAt, stableId);

    await tx.chatHistory.deleteMany({ where: { session_id: sessionId } });
    await tx.todo.deleteMany({ where: { session_id: sessionId } });
    const session = {
      auth0_user_id: auth0UserId,
      title: null,
      parent_session_id: null,
      active_context: chat.context ?? Prisma.DbNull,
      active_context_updated_at: chat.context ? startedAt : null,
      created_at: startedAt,
      updated_at: rows.lastAt,
    };
    await tx.chatSession.upsert({
      where: { id: sessionId },
      update: session,
      create: { id: sessionId, ...session },
    });
    await tx.chatHistory.createMany({ data: rows.history });
    await tx.todo.createMany({ data: rows.todos });

    if (chat.createdCvKey) {
      await tx.cvMetadata.update({
        where: { id: cvIds.get(chat.createdCvKey) as string },
        data: { chat_session_id: sessionId },
      });
    }
    rows.charges.forEach((turn, index) =>
      charges.push({
        key: `${chat.key}:${index}`,
        at: turn.at,
        costCents: turn.costCents,
        description: 'AI agent usage',
        sessionId,
        metadata: {},
      }),
    );
  }
  return charges;
}

/**
 * The account's usage after its starting credits, oldest first, each a
 * DEDUCTION as BillingService.deductBalance writes it and keyed so a run
 * rewrites it. Returns the balance they leave, in cents.
 */
async function seedUsage(
  tx: Tx,
  auth0UserId: string,
  charges: UsageCharge[],
): Promise<number> {
  let balance = INITIAL_CREDITS_CENTS;
  for (const charge of [...charges].sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  )) {
    balance = Math.round((balance - charge.costCents) * 10_000) / 10_000;
    const key = `showcase-usage:${auth0UserId}:${charge.key}`;
    const row = {
      auth0_user_id: auth0UserId,
      type: TransactionType.DEDUCTION,
      amount_cents: -charge.costCents,
      balance_after_cents: balance,
      description: charge.description,
      session_id: charge.sessionId,
      metadata: {
        ...charge.metadata,
        subscriptionDeduction: 0,
        purchasedDeduction: charge.costCents,
      },
      created_at: charge.at,
    };
    await tx.transaction.upsert({
      where: { idempotency_key: key },
      update: row,
      create: { idempotency_key: key, ...row },
    });
  }
  return balance;
}

/** What scoring the found jobs cost, in cents. */
const MATCHING_COST_CENTS = 6.3;

async function main() {
  const auth0UserId = getOpt('auth0-id') ?? DEFAULT_AUTH0_ID;
  const persona = loadPersona();
  const items = profileItems(auth0UserId, persona);

  const [user, credits] = await Promise.all([
    prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
      select: { auth0_user_id: true },
    }),
    prisma.transaction.findUnique({
      where: { idempotency_key: creditsKey(auth0UserId) },
      select: { id: true },
    }),
  ]);
  if (user && !credits && !hasFlag('force')) {
    console.error(
      `Refusing to seed: ${auth0UserId} is an existing account this script did not create.\n` +
        `Seeding would add the showcase CVs, applications and jobs to it. Pass --force ` +
        `if that is genuinely what you want.`,
    );
    process.exitCode = 1;
    return;
  }

  const foreignItems = await prisma.profileItemVersion.count({
    where: {
      auth0_user_id: auth0UserId,
      canonical_id: { notIn: items.map((item) => item.canonical_id) },
    },
  });
  if (foreignItems > 0 && !hasFlag('force')) {
    console.error(
      `Refusing to seed: ${auth0UserId} already has ${foreignItems} profile items this script did not write.\n` +
        `Seeding would add a second full profile alongside them. Pass --force ` +
        `if that is genuinely what you want.`,
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    `Seeding the showcase account ${auth0UserId} (${persona.name} ${persona.lastName})...`,
  );
  const { chats, balance } = await prisma.$transaction(
    async (tx) => {
      const created = await seedUser(tx, auth0UserId);
      await seedProfile(tx, items);
      const postings = await seedPostings(tx);
      const cvIds = await seedCvs(tx, auth0UserId);
      const scoredAt = await seedJobs(tx, auth0UserId, postings, cvIds);
      await seedApplications(tx, auth0UserId, postings, cvIds);
      const charges = await seedChats(tx, auth0UserId, persona, cvIds);
      const balance = await seedUsage(tx, auth0UserId, [
        ...charges,
        {
          key: 'job-matching',
          at: new Date(scoredAt.getTime() + 2_000),
          costCents: MATCHING_COST_CENTS,
          description: MATCH_CHARGE_DESCRIPTION,
          sessionId: null,
          metadata: {
            origin: 'manual',
            jobsMatched: FOUND_JOBS.length,
            cachedJobs: 0,
            extractedJobs: FOUND_JOBS.length,
          },
        },
      ]);
      // A new account's balance is what its seeded usage leaves.
      if (created) {
        await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: balance,
            purchased_balance_usd_cents: balance,
          },
        });
      }
      return { chats: charges.length, balance: created ? balance : null };
    },
    { timeout: 120_000 },
  );

  console.log(`  profile items: ${items.length}`);
  console.log(
    `  CVs: ${CVS.length} (thumbnails are made by the app when My CVs lists them)`,
  );
  console.log(`  applications: ${APPLICATIONS.length}`);
  console.log(
    `  Jobs For You: 1 search run with ${FOUND_JOBS.length} scored fixture postings, 1 saved search`,
  );
  console.log(
    `  chats: 3 conversations (${chats} turns), each charged as usage`,
  );
  console.log(
    balance === null
      ? '  balance: unchanged (existing account)'
      : `  balance: $${(balance / 100).toFixed(2)}`,
  );
  console.log('Done.');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
