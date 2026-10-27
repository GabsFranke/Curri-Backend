/**
 * The showcase account's chat conversations for seed-showcase.ts: three
 * finished sessions written as the agents write them (USER, AGENT,
 * TOOL_CALL and TOOL_RESULT rows with the metadata the chat panel reads),
 * so screenshots show real conversations. Only what the panel renders is
 * written: the hidden routing (`route_to`) and specialist hand-off rows,
 * which carry no text the user sees, are left out.
 *
 * Every tool name, input shape and result text is the one the real tool
 * uses; each conversation only does what the agents do.
 */

import { Prisma, TodoStatus } from '@prisma/client';
import type { CvPreviewContentType } from '../src/agent/schemas/cv-preview-content.schema';
import { FIXTURE_JOBS } from '../src/jobs/shared/providers/fixture-jobs.data';

/** An agent of the hierarchy, with its tier and coordinator (specialists). */
const AGENTS = {
  supervisor: { tier: 'supervisor' },
  application_coordinator: { tier: 'coordinator' },
  profiling_coordinator: { tier: 'coordinator' },
  job_analyst: { tier: 'specialist', coordinator: 'application_coordinator' },
  content_tailor: {
    tier: 'specialist',
    coordinator: 'application_coordinator',
  },
  cv_assembler: { tier: 'specialist', coordinator: 'application_coordinator' },
  fact_extractor: {
    tier: 'specialist',
    coordinator: 'profiling_coordinator',
  },
  profile_curator: {
    tier: 'specialist',
    coordinator: 'profiling_coordinator',
  },
} as const;

type Agent = keyof typeof AGENTS;

type Step =
  | {
      kind: 'user';
      text: string;
      attachment?: { filename: string; size: number };
    }
  | { kind: 'agent'; agent: Agent; text: string }
  | {
      kind: 'tool';
      agent: Agent;
      tool: string;
      /** The tool's user_facing_msg: the card's label. */
      message: string;
      input: Prisma.InputJsonObject;
      output: string;
    };

/** One user message and the agents' work on it. */
interface Turn {
  steps: Step[];
  /** How long the agents worked, in seconds. */
  seconds: number;
  /** What the turn cost, in cents. */
  costCents: number;
}

/** A todo of the session, as write_todo stores it. */
interface SeedTodo {
  id: string;
  content: string;
  owner: string;
  details?: string;
}

export interface ShowcaseChat {
  key: string;
  /** When the first message was sent. */
  daysAgo: number;
  /** The context sent with the first message (the "Context Added" chip). */
  context?: Prisma.InputJsonObject;
  /** The CV this conversation created, linked by `chat_session_id`. */
  createdCvKey?: string;
  /** Every todo of the session; all completed. */
  todos: SeedTodo[];
  turns: Turn[];
}

/** What the conversations are written from. */
export interface ChatSources {
  cvIds: Map<string, string>;
  /** Every template, as list_available_cv_templates lists them. */
  templates: { id: string; name: string; description: string | null }[];
  frontendCv: CvPreviewContentType;
  cobaltuneCv: CvPreviewContentType;
  persona: {
    about: Prisma.InputJsonObject;
    experience: Prisma.InputJsonObject[];
    education: Prisma.InputJsonObject[];
    skills: Prisma.InputJsonObject[];
    projects: Prisma.InputJsonObject[];
    certifications: Prisma.InputJsonObject[];
  };
}

const todoList = (todos: SeedTodo[], done: boolean) =>
  todos
    .map(
      (todo) =>
        `${'  '.repeat(todo.id.split('.').length - 1)}${done ? '✓' : '○'} ${todo.id}: ${todo.content} [${todo.owner}]`,
    )
    .join('\n');

/** A write_todo call creating `todos` (pending) or completing them. */
function writeTodo(
  agent: Agent,
  message: string,
  todos: SeedTodo[],
  operation: 'create' | 'update',
): Step {
  const done = operation === 'update';
  return {
    kind: 'tool',
    agent,
    tool: 'write_todo',
    message,
    input: {
      operation,
      todos: todos.map((todo) =>
        done
          ? { id: todo.id, status: 'completed' }
          : {
              id: todo.id,
              content: todo.content,
              owner: todo.owner,
              status: 'pending',
              ...(todo.details ? { details: todo.details } : {}),
            },
      ),
    },
    output: `Successfully ${done ? 'updated' : 'created'} todos. Current todo list:\n\n${todoList(todos, done)}\n\nTotal: ${todos.length} todo(s)`,
  };
}

const drafts = (count: number, noun: string) =>
  `Created ${count} new ${noun} draft(s), enhanced 0 existing item(s), skipped 0 duplicate(s).`;

export function showcaseChats(sources: ChatSources): ShowcaseChat[] {
  const { persona, frontendCv, cobaltuneCv } = sources;
  const frontendCvId = sources.cvIds.get('frontend') as string;
  const cobaltuneCvId = sources.cvIds.get('cobaltune') as string;
  const cobaltune = FIXTURE_JOBS.find((job) => job.id === 'fx-04');
  if (!cobaltune) {
    throw new Error('Fixture fx-04 (Cobaltune Media) not found');
  }
  const atsModern = sources.templates.find((t) => t.name === 'ATS Modern');
  if (!atsModern) {
    throw new Error(
      'Template ATS Modern not found: run npx prisma db seed first',
    );
  }

  // -------------------------------------------------------------------------
  // Importing the resume into the profile
  // -------------------------------------------------------------------------
  const importTodos: SeedTodo[] = [
    {
      id: '1',
      content: 'Import the attached resume into the profile, as it is',
      owner: 'profiling_coordinator',
      details:
        'Resume attached: Maya_Patel_Resume.pdf. The user asked for no rewording.',
    },
    {
      id: '1.1',
      content: 'Extract every section of the resume',
      owner: 'fact_extractor',
    },
    {
      id: '1.2',
      content: 'Save the extracted entries as profile drafts',
      owner: 'profile_curator',
    },
  ];
  const importChat: ShowcaseChat = {
    key: 'import',
    daysAgo: 45,
    todos: importTodos,
    turns: [
      {
        seconds: 96,
        costCents: 31.62,
        steps: [
          {
            kind: 'user',
            text: "Here's my resume. Please import it into my profile as it is.",
            attachment: { filename: 'Maya_Patel_Resume.pdf', size: 148_212 },
          },
          writeTodo(
            'supervisor',
            'Planning your resume import',
            importTodos.slice(0, 1),
            'create',
          ),
          writeTodo(
            'profiling_coordinator',
            'Breaking the import into steps',
            importTodos.slice(1),
            'create',
          ),
          {
            kind: 'agent',
            agent: 'fact_extractor',
            text: 'I read your resume and found your contact details and summary, 2 work experiences, 2 education entries, 2 projects, 2 certifications and 12 skills.',
          },
          {
            kind: 'tool',
            agent: 'profile_curator',
            tool: 'update_about_me_data_tool',
            message: 'Saving your contact details and summary',
            input: persona.about,
            output: 'Successfully created draft for About Me section.',
          },
          {
            kind: 'tool',
            agent: 'profile_curator',
            tool: 'add_new_experience_data_tool',
            message:
              'Adding your experience at Digital Studio Co and TechStart Bootcamp',
            input: { newItems: persona.experience },
            output: drafts(persona.experience.length, 'experience'),
          },
          {
            kind: 'tool',
            agent: 'profile_curator',
            tool: 'add_new_education_data_tool',
            message:
              'Adding your education at New York University and TechStart Coding Bootcamp',
            input: { newItems: persona.education },
            output: drafts(persona.education.length, 'education'),
          },
          {
            kind: 'tool',
            agent: 'profile_curator',
            tool: 'add_new_projects_data_tool',
            message: 'Adding ArtConnect and your portfolio site',
            input: { newItems: persona.projects },
            output: drafts(persona.projects.length, 'project'),
          },
          {
            kind: 'tool',
            agent: 'profile_curator',
            tool: 'add_new_certifications_data_tool',
            message: 'Adding your freeCodeCamp certifications',
            input: { newItems: persona.certifications },
            output: drafts(persona.certifications.length, 'certification'),
          },
          {
            kind: 'tool',
            agent: 'profile_curator',
            tool: 'add_new_skills_data_tool',
            message: `Adding your ${persona.skills.length} skills`,
            input: { newItems: persona.skills },
            output: drafts(persona.skills.length, 'skill'),
          },
          writeTodo(
            'profiling_coordinator',
            'Marking the import complete',
            importTodos,
            'update',
          ),
          {
            kind: 'agent',
            agent: 'profiling_coordinator',
            text:
              'Your resume is in your profile, word for word, as drafts:\n\n' +
              '- **About Me**: contact details, links and summary\n' +
              '- **Experience**: Junior Frontend Developer at Digital Studio Co, Frontend Development Intern at TechStart Bootcamp\n' +
              '- **Education**: Bachelor of Arts in Graphic Design at New York University, Full Stack Web Development certificate at TechStart Coding Bootcamp\n' +
              '- **Projects**: ArtConnect, Personal Portfolio\n' +
              '- **Certifications**: 2 from freeCodeCamp\n' +
              '- **Skills**: 12 skills, from React and TypeScript to Figma\n\n' +
              'Open **Profile** to review each draft and approve it. Once your profile is approved, I can tailor CVs from it for the jobs you want.',
          },
        ],
      },
    ],
  };

  // -------------------------------------------------------------------------
  // Rewriting the Frontend Developer CV's bullets
  // -------------------------------------------------------------------------
  const [studioExperience, bootcampExperience] = frontendCv.experience;
  const bulletsTodos: SeedTodo[] = [
    {
      id: '1',
      content:
        'Rewrite the experience bullets of the Frontend Developer CV to lead with results',
      owner: 'application_coordinator',
      details: 'Keep every figure as the profile states it.',
    },
  ];
  const bulletsChat: ShowcaseChat = {
    key: 'frontend-bullets',
    daysAgo: 30,
    context: {
      cvId: frontendCvId,
      cvName: 'Frontend Developer',
      jobTitle: 'Frontend Developer',
    },
    todos: bulletsTodos,
    turns: [
      {
        seconds: 41,
        costCents: 9.84,
        steps: [
          {
            kind: 'user',
            text: 'Can you make the bullets in my Frontend Developer CV more impact-focused? Lead with results where I have them.',
          },
          writeTodo(
            'supervisor',
            'Planning the update to your CV',
            bulletsTodos,
            'create',
          ),
          {
            kind: 'tool',
            agent: 'content_tailor',
            tool: 'search_profile',
            message: 'Looking for measurable results in your profile',
            input: { query: 'performance accessibility results metrics' },
            output:
              'Found 2 matching items:\n\n' +
              '1. [EXPERIENCE] (82.6% match) Junior Frontend Developer at Digital Studio Co\n---\n' +
              '2. [EXPERIENCE] (71.3% match) Frontend Development Intern at TechStart Bootcamp\n---',
          },
          {
            kind: 'agent',
            agent: 'content_tailor',
            text: 'Your profile backs these numbers: 5+ client websites at 95% design accuracy, 30% faster page loads, WCAG 2.1 AA compliance, a 25% gain in code quality and a component library shared by 3 client projects, plus a top 10% finish in your bootcamp cohort. I rewrote each bullet to open with the outcome and kept every figure as your profile states it.',
          },
          {
            kind: 'tool',
            agent: 'cv_assembler',
            tool: 'update_experience_item',
            message: 'Updating your experience at Digital Studio Co',
            input: {
              cvId: frontendCvId,
              experience_item: studioExperience as Prisma.InputJsonObject,
            },
            output: 'Successfully updated the experience item.',
          },
          {
            kind: 'tool',
            agent: 'cv_assembler',
            tool: 'update_experience_item',
            message: 'Updating your experience at TechStart Bootcamp',
            input: {
              cvId: frontendCvId,
              experience_item: bootcampExperience as Prisma.InputJsonObject,
            },
            output: 'Successfully updated the experience item.',
          },
          writeTodo(
            'application_coordinator',
            'Marking the update complete',
            bulletsTodos,
            'update',
          ),
          {
            kind: 'agent',
            agent: 'cv_assembler',
            text:
              'Done. Both roles in **Frontend Developer** now lead with results:\n\n' +
              '**Digital Studio Co**\n' +
              (studioExperience.highlights ?? [])
                .slice(0, 3)
                .map((line) => `- ${line}`)
                .join('\n') +
              '\n\n**TechStart Bootcamp**\n' +
              (bootcampExperience.highlights ?? [])
                .slice(0, 2)
                .map((line) => `- ${line}`)
                .join('\n') +
              '\n\nThe CV editor shows every change.',
          },
        ],
      },
    ],
  };

  // -------------------------------------------------------------------------
  // Tailoring a CV to Cobaltune Media's UI Engineer role
  // -------------------------------------------------------------------------
  const tailorTodos: SeedTodo[] = [
    {
      id: '1',
      content: `Create a CV tailored to the ${cobaltune.title} role at ${cobaltune.company}`,
      owner: 'application_coordinator',
      details: `Job URL: ${cobaltune.url}`,
    },
    {
      id: '1.1',
      content: 'Analyze the job description and plan the tailoring',
      owner: 'job_analyst',
    },
    {
      id: '1.2',
      content: 'Tailor the profile content to the role',
      owner: 'content_tailor',
    },
    { id: '1.3', content: 'Assemble the CV', owner: 'cv_assembler' },
  ];
  const shortSummary = cobaltuneCv.summary;
  // The first draft of the summary, before the user asked for a shorter one.
  const longSummary = shortSummary.replace(
    'component libraries. ',
    'component libraries. At Digital Studio Co I built the reusable component library now shared by 3 client projects, with every component keyboard accessible. ',
  );
  const cvSteps = (agent: Agent): Step[] => [
    {
      kind: 'tool',
      agent,
      tool: 'create_cv_metadata',
      message: `Creating your CV for ${cobaltune.company}`,
      input: {
        template_id: atsModern.id,
        cv_name: 'Cobaltune Media - UI Engineer',
        sections_to_include: [
          'about_me',
          'summary',
          'experience',
          'projects',
          'education',
          'skills',
          'certifications',
        ],
      },
      output:
        'Successfully created a new CV named "Cobaltune Media - UI Engineer". You will be redirected to the editor shortly.',
    },
    {
      kind: 'tool',
      agent,
      tool: 'update_about_me',
      message: 'Adding your contact details',
      input: {
        cvId: cobaltuneCvId,
        about_me: cobaltuneCv.about_me as Prisma.InputJsonObject,
      },
      output: 'Successfully updated the personal details section.',
    },
    {
      kind: 'tool',
      agent,
      tool: 'update_summary',
      message: 'Writing a summary for the UI Engineer role',
      input: { cvId: cobaltuneCvId, summary: longSummary },
      output: 'Successfully updated the summary.',
    },
    ...cobaltuneCv.experience.map(
      (item): Step => ({
        kind: 'tool',
        agent,
        tool: 'add_experience_item',
        message: `Adding your experience at ${item.company_name}`,
        input: {
          cvId: cobaltuneCvId,
          experience_item: item as Prisma.InputJsonObject,
        },
        output: 'Successfully added the new experience item.',
      }),
    ),
    ...(cobaltuneCv.projects ?? []).map(
      (item): Step => ({
        kind: 'tool',
        agent,
        tool: 'add_project_item',
        message: `Adding your ${item.project_name} project`,
        input: {
          cvId: cobaltuneCvId,
          project_item: item as Prisma.InputJsonObject,
        },
        output: 'Successfully added the new project item.',
      }),
    ),
    ...cobaltuneCv.education.map(
      (item): Step => ({
        kind: 'tool',
        agent,
        tool: 'add_education_item',
        message: `Adding your education at ${item.institution_name}`,
        input: {
          cvId: cobaltuneCvId,
          education_item: item as Prisma.InputJsonObject,
        },
        output: 'Successfully added the new education item.',
      }),
    ),
    {
      kind: 'tool',
      agent,
      tool: 'update_skills_summary',
      message: 'Adding a skills summary',
      input: {
        cvId: cobaltuneCvId,
        summary_text: cobaltuneCv.skills.summary_text ?? '',
      },
      output: 'Successfully updated the skills summary.',
    },
    ...(cobaltuneCv.skills.categorized ?? []).map(
      (category): Step => ({
        kind: 'tool',
        agent,
        tool: 'add_skill_category',
        // "UI engineering" keeps its acronym; "Frameworks" reads "frameworks".
        message: `Adding your ${category.category_name.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())} skills`,
        input: {
          cvId: cobaltuneCvId,
          skill_category: category as Prisma.InputJsonObject,
        },
        output: 'Successfully added the new skill category.',
      }),
    ),
    ...(cobaltuneCv.certifications ?? []).map(
      (item): Step => ({
        kind: 'tool',
        agent,
        tool: 'add_certification_item',
        message: `Adding your ${item.name}`,
        input: {
          cvId: cobaltuneCvId,
          certification_item: item as Prisma.InputJsonObject,
        },
        output: 'Successfully added the new certification item.',
      }),
    ),
  ];
  const tailorChat: ShowcaseChat = {
    key: 'cobaltune',
    daysAgo: 4,
    context: {
      jobTitle: cobaltune.title,
      companyName: cobaltune.company,
      jobDescription: cobaltune.description,
      jobPostUrl: cobaltune.url,
    },
    createdCvKey: 'cobaltune',
    todos: tailorTodos,
    turns: [
      {
        seconds: 108,
        costCents: 24.4,
        steps: [
          {
            kind: 'user',
            text: `Tailor a CV for this ${cobaltune.title} role at ${cobaltune.company}.`,
          },
          writeTodo(
            'supervisor',
            'Planning your tailored CV',
            tailorTodos.slice(0, 1),
            'create',
          ),
          writeTodo(
            'application_coordinator',
            'Breaking the work into steps',
            tailorTodos.slice(1),
            'create',
          ),
          {
            kind: 'agent',
            agent: 'job_analyst',
            text:
              `**What ${cobaltune.company} is looking for**\n\n` +
              'Must have:\n' +
              '- 4+ years of frontend experience\n' +
              '- Deep CSS: layout, animation and custom properties\n' +
              '- React and TypeScript\n' +
              '- Experience publishing and versioning a component library\n' +
              '- A strong eye for accessibility\n\n' +
              'Nice to have: Figma tokens workflows, Chromatic, Web Components and media players.\n\n' +
              '**Plan**: lead with the component library you built and your accessibility work, show your CSS depth and design background, and let the work carry the CV, since your 1.5 years are short of the 4+ they ask for.',
          },
          {
            kind: 'tool',
            agent: 'content_tailor',
            tool: 'search_profile',
            message: 'Looking for your component library work',
            input: { query: 'reusable component library design system' },
            output:
              'Found 2 matching items:\n\n' +
              '1. [EXPERIENCE] (84.1% match) Junior Frontend Developer at Digital Studio Co\n---\n' +
              '2. [PROJECTS] (61.7% match) Personal Portfolio\n---',
          },
          {
            kind: 'tool',
            agent: 'content_tailor',
            tool: 'search_profile',
            message: 'Looking for your CSS and accessibility experience',
            input: { query: 'CSS responsive design web accessibility WCAG' },
            output:
              'Found 3 matching items:\n\n' +
              '1. [SKILLS] (79.4% match) Web Accessibility\n---\n' +
              '2. [EXPERIENCE] (76.2% match) Junior Frontend Developer at Digital Studio Co\n---\n' +
              '3. [SKILLS] (72.8% match) Responsive Design\n---',
          },
          {
            kind: 'tool',
            agent: 'content_tailor',
            tool: 'search_profile',
            message: 'Looking for your design background',
            input: { query: 'Figma graphic design' },
            output:
              'Found 2 matching items:\n\n' +
              '1. [EDUCATION] (80.5% match) Bachelor of Arts, Graphic Design, New York University\n---\n' +
              '2. [SKILLS] (77.9% match) Figma\n---',
          },
          {
            kind: 'agent',
            agent: 'content_tailor',
            text: 'Your strongest match is the component library you built at Digital Studio Co, now shared by 3 client projects, with WCAG 2.1 AA work on every component. Your graphic design degree and Figma work speak to their partnership with designers. Chromatic, visual regression testing and publishing a versioned library are not in your profile, so I left them out rather than claim them.',
          },
          {
            kind: 'tool',
            agent: 'cv_assembler',
            tool: 'list_available_cv_templates',
            message: 'Finding templates for a UI engineering role',
            input: {},
            output: `Here are the available CV templates:\n\n${sources.templates
              .map(
                (t, i) =>
                  `${i + 1}. Name: ${t.name}\n   Description: ${t.description}\n   ID: ${t.id}`,
              )
              .join('\n\n')}`,
          },
          {
            kind: 'agent',
            agent: 'cv_assembler',
            text:
              'Here are three templates that suit a UI engineering role:\n\n' +
              '1. **ATS Modern** (recommended): clean and modern, and easy for applicant tracking systems to read\n' +
              '2. **Modern Professional**: a single column with a subtle navy blue theme\n' +
              '3. **Classic Harmony**: two columns with a prominent header, for a more designed look\n\n' +
              'Which one would you like?',
          },
        ],
      },
      {
        seconds: 64,
        costCents: 21.72,
        steps: [
          { kind: 'user', text: 'ATS Modern' },
          ...cvSteps('cv_assembler'),
          writeTodo(
            'application_coordinator',
            'Marking the CV steps complete',
            tailorTodos,
            'update',
          ),
          {
            kind: 'agent',
            agent: 'cv_assembler',
            text:
              'Your CV **Cobaltune Media - UI Engineer** is ready in the ATS Modern template.\n\n' +
              '- **Summary** leads with your component library and your design degree\n' +
              '- **Experience** puts the shared component library, design accuracy and accessibility work first\n' +
              '- **Skills** are grouped into UI engineering, frameworks and design\n\n' +
              'The posting asks for 4+ years and your CV shows 1.5, so it leans on what you have built. Want any changes?',
          },
        ],
      },
      {
        seconds: 17,
        costCents: 4.93,
        steps: [
          { kind: 'user', text: 'Can you make the summary a bit shorter?' },
          {
            kind: 'tool',
            agent: 'cv_assembler',
            tool: 'update_summary',
            message: 'Shortening your summary',
            input: { cvId: cobaltuneCvId, summary: shortSummary },
            output: 'Successfully updated the summary.',
          },
          {
            kind: 'agent',
            agent: 'cv_assembler',
            text: `Done. The summary is now three sentences:\n\n> ${shortSummary}`,
          },
        ],
      },
    ],
  };

  return [importChat, bulletsChat, tailorChat];
}

/** The rows of one conversation, in the order the panel reads them. */
export function chatRows(
  chat: ShowcaseChat,
  sessionId: string,
  auth0UserId: string,
  startedAt: Date,
  id: (...parts: string[]) => string,
) {
  const history: Prisma.ChatHistoryCreateManyInput[] = [];
  /** What each turn cost, charged when it ended. */
  const charges: { at: Date; costCents: number }[] = [];
  /** Each specialist's run, as its namespace names it. */
  const namespaceOf = (agent: Agent): string[] => {
    const info = AGENTS[agent];
    if (info.tier === 'supervisor') return [];
    if (!('coordinator' in info)) return [agent];
    return [info.coordinator, `${agent}:${id(sessionId, 'run', agent)}`];
  };
  const agentMetadata = (agent: Agent) => ({
    tier: AGENTS[agent].tier,
    agentName: agent,
    namespace: namespaceOf(agent),
  });

  // A minute between turns, the steps of a turn spread over its seconds.
  let turnStart = startedAt.getTime();
  let contextSent = false;
  for (const [turnIndex, turn] of chat.turns.entries()) {
    const agentSteps = turn.steps.length - 1;
    turn.steps.forEach((step, stepIndex) => {
      const share = agentSteps > 0 ? stepIndex / agentSteps : 0;
      const at = new Date(turnStart + share * turn.seconds * 1000);
      const rowId = id(sessionId, 'row', String(turnIndex), String(stepIndex));
      const progress =
        stepIndex === 0
          ? {}
          : {
              elapsed_time: Math.round(share * turn.seconds * 1000) / 1000,
              credits_used: Math.round(share * turn.costCents * 10000) / 10000,
            };
      const base = {
        id: rowId,
        auth0_user_id: auth0UserId,
        session_id: sessionId,
        timestamp: at,
        created_at: at,
        ...progress,
      };

      if (step.kind === 'user') {
        history.push({
          ...base,
          role: 'USER',
          content: step.text,
          agent_type: null,
          metadata: {
            attachment: step.attachment
              ? {
                  type: 'pdf',
                  filename: step.attachment.filename,
                  mimeType: 'application/pdf',
                  storageKey: '',
                  size: step.attachment.size,
                }
              : null,
          },
        });
        return;
      }

      // The first agent row of the conversation carries the context the
      // user sent, which the panel shows as "Context Added".
      const context =
        chat.context && !contextSent
          ? {
              contextChangeEvent: true,
              context: chat.context,
              previousContext: null,
            }
          : {};
      contextSent = true;

      if (step.kind === 'agent') {
        history.push({
          ...base,
          role: 'AGENT',
          content: step.text,
          agent_type: step.agent,
          metadata: {
            type: 'agent_response',
            agent_type: 'supervisor',
            node: 'agent',
            ...agentMetadata(step.agent),
            ...context,
          },
        });
        return;
      }

      const callId = `call_${id(rowId, 'call').replace(/-/g, '')}`;
      const args = { ...step.input, user_facing_msg: step.message };
      history.push({
        ...base,
        role: 'TOOL_CALL',
        content: `🔧 ${step.message}`,
        agent_type: step.agent,
        metadata: {
          type: 'tool_call',
          tool_name: step.tool,
          tool_input: args,
          tool_call_id: callId,
          tool_call: {
            id: callId,
            name: step.tool,
            args,
            type: 'tool_call',
          },
          user_facing_msg: step.message,
          node: 'agent',
          ...agentMetadata(step.agent),
          ...context,
        },
      });
      // The result lands a moment after the call.
      const resultAt = new Date(at.getTime() + 5);
      history.push({
        ...base,
        id: id(rowId, 'result'),
        timestamp: resultAt,
        created_at: resultAt,
        role: 'TOOL_RESULT',
        content: `Result from: ${step.tool}`,
        agent_type: step.agent,
        metadata: {
          type: 'tool_result',
          tool_name: step.tool,
          tool_output: step.output,
          tool_call_id: callId,
          node: 'tools',
          ...agentMetadata(step.agent),
        },
      });
    });
    charges.push({
      at: history[history.length - 1].timestamp as Date,
      costCents: turn.costCents,
    });
    turnStart += turn.seconds * 1000 + 60_000;
  }

  const todos: Prisma.TodoCreateManyInput[] = chat.todos.map((todo) => {
    const parts = todo.id.split('.');
    return {
      id: id(sessionId, 'todo', todo.id),
      session_id: sessionId,
      todo_id: todo.id,
      content: todo.content,
      status: TodoStatus.COMPLETED,
      owner: todo.owner,
      details: todo.details ?? null,
      parent_id: parts.length > 1 ? parts.slice(0, -1).join('.') : null,
      depth: parts.length - 1,
    };
  });

  const lastAt = history[history.length - 1].timestamp as Date;
  return { history, todos, charges, lastAt };
}
