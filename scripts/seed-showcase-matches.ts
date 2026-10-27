/**
 * The showcase account's Jobs For You match scores for seed-showcase.ts:
 * one judged score per fixture posting it found, as the match judge stores
 * them (`match_score`, version 3). Each posting's requirements are the
 * ones its description states; evidence is quoted from Maya Patel's
 * profile, and only a met requirement has any.
 */

import type { JudgedScore } from '../src/jobs/shared/matching/match-judge.reply';

type SeedScore = Omit<JudgedScore, 'version' | 'model'>;

const must = (text: string, evidence?: string) => ({
  text,
  kind: 'must' as const,
  met: evidence !== undefined,
  evidence: evidence ?? null,
});
const nice = (text: string, evidence?: string) => ({
  text,
  kind: 'nice' as const,
  met: evidence !== undefined,
  evidence: evidence ?? null,
});

/** Her experience as the judge reads it, with the posting's ask. */
const experience = (
  verdict: NonNullable<JudgedScore['experience']>['verdict'],
  note: string,
  requiredYears: number,
  requiredLevel: string | null,
): JudgedScore['experience'] => ({
  verdict,
  note,
  candidateYears: 1.5,
  candidateLevel: 'junior',
  requiredYears,
  requiredLevel,
});

const REACT_AT_WORK =
  'Builds client web applications in React and TypeScript at Digital Studio Co.';
const WEB_BASICS =
  'JavaScript, HTML5 and CSS3 are in her skills, used on 5+ client websites.';
const ACCESSIBILITY =
  'Brought client sites to WCAG 2.1 AA compliance at Digital Studio Co.';

/** The score of each found posting, by fixture id. */
export const MATCHES: Record<string, SeedScore> = {
  'fx-03': {
    overall: 90,
    requirements: [
      must(
        '1+ year of experience (internships and bootcamp projects count)',
        '1.5 years as a Junior Frontend Developer, after a 16-week bootcamp internship.',
      ),
      must('Working knowledge of JavaScript, HTML and CSS', WEB_BASICS),
      must('Some experience with React', REACT_AT_WORK),
      must('Basic Git skills', 'Git is in her skills.'),
      must(
        'Eagerness to learn and to ask questions',
        'Received the "Most Improved Developer" award at TechStart Bootcamp.',
      ),
      nice('TypeScript', 'TypeScript is in her skills and her daily work.'),
      nice('Accessibility basics', ACCESSIBILITY),
      nice(
        'Experience with Figma',
        'Builds client sites from Figma designs with 95% design accuracy.',
      ),
      nice('An interest in education technology'),
    ],
    experience: experience(
      'meets',
      '1.5 years of frontend work against the 1+ year asked.',
      1,
      'junior',
    ),
    role: {
      verdict: 'match',
      note: 'A junior frontend role, the role she has now.',
      category: 'frontend',
    },
    summary:
      'A close fit: she meets every requirement, and her accessibility and Figma work cover most of the extras.',
  },
  'fx-04': {
    overall: 68,
    requirements: [
      must('4+ years of frontend experience'),
      must(
        'Deep CSS knowledge, including layout, animation and custom properties',
        'CSS3, Sass/SCSS and responsive design are in her skills; her portfolio site was featured on CSS Design Awards.',
      ),
      must('React and TypeScript', REACT_AT_WORK),
      must('Experience publishing and versioning a component library'),
      must('A strong eye for accessibility', ACCESSIBILITY),
      nice('Figma tokens workflows'),
      nice('Chromatic'),
      nice('Web Components'),
      nice('Experience with media players'),
    ],
    experience: experience(
      'below',
      '1.5 years of frontend work against the 4+ years asked.',
      4,
      'mid',
    ),
    role: {
      verdict: 'match',
      note: 'A frontend role built around UI components, close to her current work.',
      category: 'frontend',
    },
    summary:
      'Strong on CSS, React and accessibility, and she built a shared component library, but she is short of the 4+ years and has not published a versioned library.',
  },
  'fx-12': {
    overall: 62,
    requirements: [
      must('2+ years of professional web development'),
      must(
        'Next.js and React',
        'Built her portfolio site with Next.js; uses React at work.',
      ),
      must('TypeScript', 'TypeScript is in her skills and her daily work.'),
      must('Node.js'),
      must('PostgreSQL and SQL query design'),
      must('Experience with authentication flows and payments'),
      nice('Redis'),
      nice('Prisma'),
      nice('Stripe'),
      nice('Game industry experience'),
      nice(
        'A portfolio of shipped side projects',
        'ArtConnect, and a portfolio site with 1,000+ monthly visitors.',
      ),
    ],
    experience: experience('close', '1.5 years against the 2+ asked.', 2, null),
    role: {
      verdict: 'adjacent',
      note: 'Full stack; her experience is on the frontend side.',
      category: 'fullstack',
    },
    summary:
      'Matches the Next.js, React and TypeScript side, but the Node.js and PostgreSQL work is not in her profile yet.',
  },
  'fx-02': {
    overall: 56,
    requirements: [
      must('3+ years of experience building web applications'),
      must('Strong Vue.js (Vue 3, Composition API) and JavaScript skills'),
      must(
        'Good command of CSS, responsive layouts and SCSS',
        'CSS3, Sass/SCSS and responsive design are in her skills.',
      ),
      must('Experience consuming REST APIs', 'REST APIs are in her skills.'),
      must('Fluent English'),
      nice('TypeScript', 'TypeScript is in her skills and her daily work.'),
      nice('Nuxt'),
      nice('Pinia'),
      nice('Vitest'),
      nice('German language skills'),
      nice(
        'E-commerce experience',
        'Built an e-commerce site among her 8 bootcamp projects.',
      ),
    ],
    experience: experience(
      'below',
      '1.5 years against the 3+ asked.',
      3,
      'mid',
    ),
    role: {
      verdict: 'match',
      note: 'A frontend role, in Vue rather than React.',
      category: 'frontend',
    },
    summary:
      'Her CSS and REST work fit, but the role is built on Vue.js, which is not in her profile, and asks for 3+ years.',
  },
  'fx-01': {
    overall: 41,
    requirements: [
      must('5+ years of professional frontend experience'),
      must('Expert knowledge of React and TypeScript'),
      must('Solid HTML, CSS and modern JavaScript', WEB_BASICS),
      must('State management (Redux or Zustand) and REST APIs'),
      must('Strong testing habits with Jest and React Testing Library'),
      nice('Next.js', 'Built her portfolio site with Next.js.'),
      nice('GraphQL'),
      nice('Storybook'),
      nice('Experience in healthcare or other regulated domains'),
      nice('Cypress or Playwright'),
    ],
    experience: experience(
      'below',
      '1.5 years against the 5+ asked, for a senior role with mentoring.',
      5,
      'senior',
    ),
    role: {
      verdict: 'match',
      note: 'A frontend role, at a senior level.',
      category: 'frontend',
    },
    summary:
      'Her web fundamentals fit, but the role asks for 5+ years and expert React, well beyond her 1.5 years.',
  },
  'fx-11': {
    overall: 38,
    requirements: [
      must('3+ years of full stack experience'),
      must('React and TypeScript', REACT_AT_WORK),
      must('Node.js (Express or NestJS)'),
      must('PostgreSQL'),
      must('REST API design'),
      must('Product ownership and async written communication'),
      nice('GraphQL'),
      nice('AWS'),
      nice('Docker'),
      nice('Real-time collaboration (WebSockets, CRDTs)'),
      nice('Construction or field-service experience'),
    ],
    experience: experience(
      'below',
      '1.5 years of frontend work against 3+ years of full stack.',
      3,
      'mid',
    ),
    role: {
      verdict: 'adjacent',
      note: 'Full stack; her experience is on the frontend side.',
      category: 'fullstack',
    },
    summary:
      'Only the React and TypeScript side matches; the backend half of the role is not in her profile.',
  },
  'fx-14': {
    overall: 27,
    requirements: [
      must('5+ years of software engineering experience'),
      must('TypeScript across frontend and backend'),
      must('React', REACT_AT_WORK),
      must('Node.js'),
      must('GraphQL (Apollo or similar)'),
      must('PostgreSQL'),
      must('Experience with caching strategies and CDNs'),
      nice('ProseMirror or Slate'),
      nice('Kubernetes'),
      nice('Elasticsearch'),
      nice('Open source contributions'),
    ],
    experience: experience(
      'below',
      '1.5 years against the 5+ asked.',
      5,
      'senior',
    ),
    role: {
      verdict: 'adjacent',
      note: 'A senior full stack role; her experience is frontend.',
      category: 'fullstack',
    },
    summary:
      'A senior full stack role where React is the only overlap with her profile.',
  },
  'fx-13': {
    overall: 23,
    requirements: [
      must('3+ years of experience with Ruby on Rails'),
      must('JavaScript and HTML/CSS', WEB_BASICS),
      must('PostgreSQL'),
      must('RSpec'),
      must('Experience with background jobs (Sidekiq)'),
      must(
        'Clear communication with non-technical colleagues',
        'Builds websites for small business clients.',
      ),
      nice('Hotwire (Turbo, Stimulus)'),
      nice('React', REACT_AT_WORK),
      nice('Retail or POS experience'),
      nice('AWS'),
    ],
    experience: experience(
      'below',
      'No Ruby on Rails experience against the 3+ years asked.',
      3,
      'mid',
    ),
    role: {
      verdict: 'adjacent',
      note: 'A Rails full stack role; her experience is frontend JavaScript.',
      category: 'fullstack',
    },
    summary:
      'Her JavaScript and HTML/CSS carry over, but the role centers on Ruby on Rails, which is not in her profile.',
  },
  'fx-06': {
    overall: 17,
    requirements: [
      must('4+ years of backend development experience'),
      must('Strong Node.js and TypeScript'),
      must('Experience designing REST APIs'),
      must('Solid SQL and PostgreSQL skills'),
      must('Experience with message queues (Kafka, RabbitMQ or SQS)'),
      must('Writing automated tests'),
      nice('NestJS'),
      nice('TimescaleDB'),
      nice('AWS (Lambda, ECS)'),
      nice('Docker'),
      nice('An interest in clean energy'),
    ],
    experience: experience(
      'below',
      'No backend experience against the 4+ years asked.',
      4,
      'mid',
    ),
    role: {
      verdict: 'different',
      note: 'A backend role; her experience is frontend.',
      category: 'backend',
    },
    summary: 'A backend role with little overlap beyond TypeScript.',
  },
  'fx-05': {
    overall: 12,
    requirements: [
      must(
        '8+ years of frontend engineering experience, including 2+ years as a lead or architect',
      ),
      must('Expert React and TypeScript'),
      must('Micro-frontend architecture (Module Federation or similar)'),
      must('Strong knowledge of web security (CSP, OAuth 2.0, OWASP)'),
      must('Excellent stakeholder communication'),
      nice('Financial services experience'),
      nice('Angular'),
      nice('Scaling CI/CD for large frontend monorepos'),
    ],
    experience: experience(
      'below',
      '1.5 years against the 8+ asked, with no lead experience.',
      8,
      'lead',
    ),
    role: {
      verdict: 'adjacent',
      note: 'A frontend leadership role.',
      category: 'frontend',
    },
    summary:
      'A lead architect role asking for 8+ years, far beyond her current level.',
  },
};
