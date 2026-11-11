import type { SamplePersonaCv } from '../../sample-cv/sample-persona';

/**
 * The home page's sample session (frontend `components/landing/LiveSample.tsx`):
 * three built-in personas, each tailored to a sample posting in their field.
 * `npm run landing:samples` renders them into `frontend/public/landing-sample/`.
 *
 * A tailored CV only reorders and rewords what the persona's own CV already
 * says: no new employers, numbers, skills or certificates.
 */

/** A part of the CV one of Curri's tools writes. */
export type LandingPart =
  | { section: 'about_me' }
  | { section: 'summary' }
  | { section: 'experience'; index: number }
  | { section: 'education'; index: number }
  | { section: 'certifications'; index: number }
  /** A skill category; the first also brings the skills' summary_text. */
  | { section: 'skills'; index: number };

/** One write of the session, in order: the chat row's text and the part it adds. */
export interface LandingWrite {
  /** The row's text, as Curri's `user_facing_msg` reads in a real run. */
  label: string;
  part: LandingPart;
}

export interface LandingSample {
  /** A built-in persona id (`SAMPLE_PERSONAS`). */
  persona: string;
  /** Template seed folders: the persona's own template first, then the Design tab's others. */
  templates: string[];
  /** Sections shown over `SAMPLE_SECTION_VISIBILITY`. */
  section_visibility?: Record<string, boolean>;
  /** The persona's CV, tailored to the posting. */
  tailor: (cv: SamplePersonaCv) => SamplePersonaCv;
  /** Every part of the tailored CV the session writes, in the order Curri writes them. */
  writes: LandingWrite[];
}

/** `items` reordered by `order` (indexes into the original). */
const pick = <T>(items: T[], order: number[]): T[] =>
  order.map((index) => items[index]);

export const LANDING_SAMPLES: LandingSample[] = [
  {
    persona: 'arjun-mehta',
    templates: ['ats-corporate', 'bento', 'keyline'],
    tailor: (cv) => ({
      ...cv,
      about_me: {
        ...cv.about_me,
        target_job_title: 'Senior Backend Engineer, Payments',
      },
      summary:
        'Senior backend engineer with ten years on payment, ordering and logistics systems. On the payments core at Paysetu I build Go services on PostgreSQL and Kafka that handle nine million transactions a day, with idempotency designed in from the start. I run them on Kubernetes in AWS and care about boring, correct systems and clear runbooks.',
      experience: cv.experience.map((role, index) => {
        if (index === 0) {
          return {
            ...role,
            highlights: [
              'Designed idempotency keys and retry handling that ended duplicate debits during bank-side timeouts',
              'Led the move from a shared PostgreSQL instance to per-service databases with zero downtime',
              'Brought p99 latency of the payment-authorisation API down from 840 ms to 210 ms',
              'Interview for the platform team and mentor four engineers on the SDE-2 promotion track',
            ],
          };
        }
        if (index === 1) {
          return {
            ...role,
            highlights: pick(role.highlights ?? [], [1, 0, 2]),
          };
        }
        return role;
      }),
      skills: {
        ...cv.skills,
        categorized: (cv.skills.categorized ?? []).map((category) =>
          category.category_name === 'Infrastructure'
            ? {
                ...category,
                skill_list: [
                  'Kubernetes',
                  'AWS',
                  'Docker',
                  'Terraform',
                  'Prometheus',
                  'Grafana',
                ],
              }
            : category,
        ),
      },
    }),
    writes: [
      {
        label: 'Updating your personal details',
        part: { section: 'about_me' },
      },
      { label: 'Writing your tailored summary', part: { section: 'summary' } },
      {
        label: 'Adding your Paysetu experience',
        part: { section: 'experience', index: 0 },
      },
      {
        label: 'Adding your Kirana Cart experience',
        part: { section: 'experience', index: 1 },
      },
      {
        label: 'Adding your Tessaract Systems experience',
        part: { section: 'experience', index: 2 },
      },
      {
        label: 'Adding your education',
        part: { section: 'education', index: 0 },
      },
      { label: 'Adding your languages', part: { section: 'skills', index: 0 } },
      {
        label: 'Adding systems and data skills',
        part: { section: 'skills', index: 1 },
      },
      {
        label: 'Adding infrastructure skills',
        part: { section: 'skills', index: 2 },
      },
      {
        label: 'Adding engineering practices',
        part: { section: 'skills', index: 3 },
      },
    ],
  },
  {
    persona: 'amara-nwosu',
    templates: ['rotation', 'register', 'sidenote'],
    section_visibility: { certifications: true },
    tailor: (cv) => ({
      ...cv,
      about_me: {
        ...cv.about_me,
        target_job_title: 'Charge Nurse, Cardiovascular ICU',
      },
      summary:
        'CCRN-certified critical care nurse with ten years at the bedside, the last eight in cardiovascular and medical ICUs. In the CVICU at Gulf Coast Heart Institute I recovered open-heart patients with chest tubes, pacing wires and IABPs. Today I run a 36-bed medical ICU as relief charge nurse and precept new nurses, and I turn quality data into practical changes at the bedside.',
      experience: cv.experience.map((role, index) =>
        index === 0
          ? { ...role, highlights: pick(role.highlights ?? [], [1, 2, 0, 3]) }
          : role,
      ),
      skills: {
        ...cv.skills,
        categorized: pick(
          (cv.skills.categorized ?? []).map((category) => {
            if (category.category_name === 'Critical Care') {
              return {
                ...category,
                skill_list: [
                  'Post-cardiac surgery care',
                  'Mechanical ventilation',
                  'Vasoactive titration',
                  'CRRT',
                  'ECMO',
                  'Sepsis management',
                ],
              };
            }
            if (category.category_name === 'Monitoring & Devices') {
              return {
                ...category,
                skill_list: [
                  'IABP',
                  'Impella',
                  'Pulmonary artery catheters',
                  'Arterial and central lines',
                  'Cardiac rhythm interpretation',
                ],
              };
            }
            return category;
          }),
          [0, 1, 3, 2],
        ),
      },
    }),
    writes: [
      {
        label: 'Updating your personal details',
        part: { section: 'about_me' },
      },
      { label: 'Writing your tailored summary', part: { section: 'summary' } },
      {
        label: 'Adding your Bayou City Medical Center experience',
        part: { section: 'experience', index: 0 },
      },
      {
        label: 'Adding your Gulf Coast Heart Institute experience',
        part: { section: 'experience', index: 1 },
      },
      {
        label: 'Adding your Memorial Ridge Hospital experience',
        part: { section: 'experience', index: 2 },
      },
      { label: 'Adding your BSN', part: { section: 'education', index: 0 } },
      {
        label: 'Adding your CCRN certification',
        part: { section: 'certifications', index: 0 },
      },
      {
        label: 'Adding your RN license',
        part: { section: 'certifications', index: 1 },
      },
      {
        label: 'Adding critical care skills',
        part: { section: 'skills', index: 0 },
      },
      {
        label: 'Adding monitoring and device skills',
        part: { section: 'skills', index: 1 },
      },
      {
        label: 'Adding leadership skills',
        part: { section: 'skills', index: 2 },
      },
      {
        label: 'Adding systems and documentation skills',
        part: { section: 'skills', index: 3 },
      },
    ],
  },
  {
    persona: 'kenji-watanabe',
    templates: ['carte', 'index-tab', 'keyline'],
    section_visibility: { certifications: true },
    tailor: (cv) => ({
      ...cv,
      about_me: {
        ...cv.about_me,
        target_job_title: 'Executive Chef, Restaurant & Banquets',
      },
      summary:
        'Executive chef with more than 20 years in professional kitchens, trained in Vancouver and Osaka. I have run hotel banquets for up to 400 guests and a kitchen team of 32 on a $2.4M food budget, and at Kaigan I brought food cost down to 28%. I build menus around what local fishers and farmers bring in each week, and I run kitchens that are calm, organized and profitable.',
      experience: cv.experience.map((role, index) => {
        if (index === 0) {
          return {
            ...role,
            highlights: pick(role.highlights ?? [], [1, 0, 3, 2]),
          };
        }
        if (index === 1) {
          return {
            ...role,
            highlights: pick(role.highlights ?? [], [1, 0, 2]),
          };
        }
        return role;
      }),
      skills: {
        ...cv.skills,
        categorized: pick(
          (cv.skills.categorized ?? []).map((category) => {
            if (category.category_name === 'Kitchen Operations') {
              return {
                ...category,
                skill_list: [
                  'Banquet production',
                  'Food and labour costing',
                  'Inventory and ordering',
                  'Supplier relationships',
                  'Kitchen design',
                ],
              };
            }
            if (category.category_name === 'Culinary') {
              return {
                ...category,
                skill_list: [
                  'Seasonal menu development',
                  'Japanese cuisine and kaiseki',
                  'Whole-fish butchery',
                  'Fermentation',
                  'Dry-aging and curing',
                ],
              };
            }
            return category;
          }),
          [1, 0, 2, 3],
        ),
      },
    }),
    writes: [
      {
        label: 'Updating your personal details',
        part: { section: 'about_me' },
      },
      { label: 'Writing your tailored summary', part: { section: 'summary' } },
      {
        label: 'Adding your Kaigan experience',
        part: { section: 'experience', index: 0 },
      },
      {
        label: 'Adding your Driftwood Room experience',
        part: { section: 'experience', index: 1 },
      },
      {
        label: 'Adding your Saltwater & Ash experience',
        part: { section: 'experience', index: 2 },
      },
      {
        label: 'Adding your Tsuji Culinary Institute diploma',
        part: { section: 'education', index: 0 },
      },
      {
        label: 'Adding your culinary arts diploma',
        part: { section: 'education', index: 1 },
      },
      {
        label: 'Adding your Red Seal',
        part: { section: 'certifications', index: 0 },
      },
      {
        label: 'Adding your FOODSAFE certificate',
        part: { section: 'certifications', index: 1 },
      },
      {
        label: 'Adding kitchen operations skills',
        part: { section: 'skills', index: 0 },
      },
      {
        label: 'Adding culinary skills',
        part: { section: 'skills', index: 1 },
      },
      {
        label: 'Adding leadership skills',
        part: { section: 'skills', index: 2 },
      },
      {
        label: 'Adding food safety and systems skills',
        part: { section: 'skills', index: 3 },
      },
    ],
  },
];
