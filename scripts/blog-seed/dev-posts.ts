/**
 * Twelve short posts for seed-blog.ts, so a local blog has enough posts for
 * every page and component: two list pages, previous and next links, the
 * recent posts list and search. They vary on purpose: short and long
 * titles, posts with and without a cover, one with no image at all, and
 * bodies with headings, lists, a table, quotes and internal links.
 *
 * Images are files in ./images, named as each post lists them. Like a
 * published post, they only describe what Curri does and link only to
 * Curri's own pages.
 */

export interface DevPost {
  slug: string;
  title: string;
  description: string;
  excerpt: string;
  /** Days before the seed run it reads as published. */
  daysAgo: number;
  /** One of `images`, or null for no cover. */
  coverImage: string | null;
  images: { file: string; alt: string }[];
  bodyMarkdown: string;
}

const APPLICATIONS_ALT =
  'The Applications page in Curri with follow-ups that need attention, a job search summary chart and a board of applications by stage';
const JOBS_ALT =
  'The Jobs For You page in Curri with job cards, each with its match score and the requirements the profile meets';

export const DEV_POSTS: DevPost[] = [
  {
    slug: 'following-up-after-a-job-application',
    title: 'Following Up After a Job Application: When, How and How Often',
    description:
      'A simple follow-up rhythm after you apply: when to send the first note, what to say, and when to move on.',
    excerpt:
      'Most applications get no reply at all. A short, well-timed follow-up is the cheapest way to stand out, as long as you know when to stop.',
    daysAgo: 5,
    coverImage: 'applications.jpg',
    images: [{ file: 'applications.jpg', alt: APPLICATIONS_ALT }],
    bodyMarkdown: `Most applications get no reply at all. A short, well-timed follow-up is the cheapest way to stand out, as long as you know when to stop.

## When to follow up

- **One week after applying**, if the posting named no timeline.
- **Two business days after an interview**, with a thank-you that mentions one thing you discussed.
- **On the date they gave you**, if they said they would decide by then.

## What to write

Keep it to three sentences: the role and when you applied, one reason you fit, and a question that is easy to answer. "Is the role still open?" is easier to reply to than "Any updates?".

## When to move on

After two follow-ups with no answer, mark the application as closed in your head and put the energy into the next one.

## Keeping track in Curri

Set a follow-up date on an application and Curri's Applications page lists it under **Needs attention** when it is due or late, next to applications that have gone quiet for a while.

If you want the full system, start with [how to tailor your resume for each job](/blog/how-to-tailor-resume-for-each-job-fast).`,
  },
  {
    slug: 'must-haves-vs-nice-to-haves',
    title: 'Reading a Job Posting: Must-Haves vs Nice-to-Haves',
    description:
      'How to tell the requirements a hiring team will hold you to from the wish list, and what to do about the gaps.',
    excerpt:
      'Job postings mix hard requirements with a wish list. Learning to tell them apart saves you from skipping jobs you could get.',
    daysAgo: 7,
    coverImage: 'jobs-for-you.jpg',
    images: [{ file: 'jobs-for-you.jpg', alt: JOBS_ALT }],
    bodyMarkdown: `Job postings mix hard requirements with a wish list. Learning to tell them apart saves you from skipping jobs you could get.

## Reading the signals

| The posting says | It usually means |
| --- | --- |
| "Required", "must have", "you have" | A filter: missing it often ends the review |
| "Nice to have", "bonus", "a plus" | A tiebreaker between good candidates |
| "Familiarity with" | You have seen it and can learn it fast |
| A years count, like "4+ years" | A rough level, often flexible for strong work |

## What to do with the gaps

1. Cover every must-have you meet in your resume, in the posting's own words.
2. For a missing must-have, show the closest thing you have done.
3. Ignore the nice-to-haves you lack; mention the ones you have.

## Seeing it per job in Curri

When you score a job in Jobs For You, Curri lists the posting's requirements and marks the ones your profile meets, with a match score and a one-line reason.

Browse [open jobs](/jobs) to try it on a real posting.`,
  },
  {
    slug: 'ats-explained',
    title: 'ATS, Explained',
    description:
      'What an applicant tracking system does with your resume, and the formatting choices that keep it readable.',
    excerpt:
      'An applicant tracking system is the database your resume lands in. A few formatting habits keep it readable for the software and for the person after it.',
    daysAgo: 12,
    coverImage: null,
    images: [],
    bodyMarkdown: `An applicant tracking system (ATS) is the database your resume lands in. Recruiters search it, filter it and read from it, so a resume that the system cannot read well is a resume nobody sees.

## What the system does

- **Parses** your resume into fields: name, contact details, jobs, dates, skills.
- **Stores** it with your application, so recruiters can search across candidates.
- **Shows** a recruiter the parsed text, and often the original file.

## Habits that keep it readable

- Use standard section names: Experience, Education, Skills.
- Keep text as text: no skills inside images or text boxes.
- Write dates the same way everywhere.
- Use the posting's words for skills you really have.

> The goal is not to trick a filter. It is to make sure the true parts of your experience are easy to find.

Curri's templates include ATS-friendly layouts, built for exactly this. Read more about [how Curri approaches ATS optimization](/features/ats-optimization).`,
  },
  {
    slug: 'apply-without-meeting-every-requirement',
    title: "Should You Apply If You Don't Meet Every Requirement?",
    description:
      'Why a partial match is often worth an application, and how to decide which gaps matter.',
    excerpt:
      'Short answer: often, yes. Requirements lists are written for an ideal candidate who rarely applies. Here is how to judge your own gaps.',
    daysAgo: 16,
    coverImage: null,
    images: [],
    bodyMarkdown: `Short answer: often, yes. Requirements lists are written for an ideal candidate who rarely applies.

## A quick test

Ask three questions about each gap:

1. Is it a must-have or a nice-to-have?
2. Have I done something close to it?
3. Could I explain how I would close it in my first months?

If you meet most must-haves and can answer the last two for the rest, apply.

## Gaps that usually matter

- A licence or certification the job legally needs.
- A core language or tool the whole team works in every day.
- A level of seniority far above yours, such as leading a team when you have not led a project.

## Gaps that usually do not

- One tool out of a long list.
- A years count you miss by a little, when your work shows the level.

In Curri, a moderate match score with most of the requirements marked as met is a good sign the job deserves a [tailored resume](/features/resume-builder).`,
  },
  {
    slug: 'choosing-a-resume-template',
    title: 'Choosing a Resume Template That Fits Your Industry',
    description:
      'Single column or two columns, plain or designed: how to pick a resume template for the jobs you want.',
    excerpt:
      'A template is a container for your content, not a personality. Pick one for the people and systems that will read it.',
    daysAgo: 20,
    coverImage: 'templates.jpg',
    images: [
      {
        file: 'templates.jpg',
        alt: 'The CV Templates panel in Curri with template previews next to a live preview of the ATS Modern template',
      },
      {
        file: 'style-editor.jpg',
        alt: "Curri's Style Editor with typography, color and layout variables next to a template preview",
      },
    ],
    bodyMarkdown: `A template is a container for your content, not a personality. Pick one for the people and systems that will read it.

## By industry

- **Corporate, finance, government:** a plain single column with standard headings.
- **Tech:** single column, with room for projects and a skills section.
- **Design and creative roles:** a little more layout is fine, but your portfolio does the heavy lifting.

## Single column or two?

Single column is the safest for applicant tracking systems. Two columns can look great when printed, but check that the reading order still makes sense.

## Browsing templates in Curri

The CV Templates panel shows every template with a live preview.

Public templates cannot be edited directly: duplicate one to make it yours, then change its typography, colors and layout in the Style Editor.

![Curri's Style Editor with typography, color and layout variables next to a template preview](images/style-editor.jpg)

See all of Curri's [professional templates](/features/professional-templates).`,
  },
  {
    slug: 'writing-a-resume-summary',
    title: 'Writing a Resume Summary That Gets Read',
    description:
      'Three sentences that tell a recruiter who you are, what you do best and what you want next.',
    excerpt:
      'A resume summary has one job: make the reader want to keep going. Three sentences are enough.',
    daysAgo: 24,
    coverImage: 'cv-editor.jpg',
    images: [
      {
        file: 'cv-editor.jpg',
        alt: 'A tailored CV open in the Curri editor, with the chat that built it alongside',
      },
    ],
    bodyMarkdown: `A resume summary has one job: make the reader want to keep going. Three sentences are enough.

## A three-sentence shape

1. **Who you are:** your role and level, in the posting's words.
2. **What you do best:** one or two strengths, with proof.
3. **What you bring to this job:** the overlap between your work and theirs.

## Before and after

> Motivated developer passionate about technology and always eager to learn new things.

> Frontend developer who builds accessible React interfaces, with a component library now shared by three client projects. Looking to bring that work to a design systems team.

The second one names the role, shows proof and points at the job.

## Tailoring it in Curri

When Curri tailors a CV to a job, it writes the summary for that role, and you can ask the chat to change it, for example to make it shorter.`,
  },
  {
    slug: 'how-many-resume-versions',
    title: 'How Many Versions of Your Resume Do You Actually Need?',
    description:
      'One master record, a few base versions and one tailored copy per application: a setup that stays manageable.',
    excerpt:
      'Fewer than you think, as long as they come from one source of truth. Here is a setup that stays manageable.',
    daysAgo: 29,
    coverImage: 'my-cvs.jpg',
    images: [
      {
        file: 'my-cvs.jpg',
        alt: 'The My CVs page in Curri with four CVs, their status, seniority, tags and number of applications',
      },
    ],
    bodyMarkdown: `Fewer than you think, as long as they come from one source of truth.

## The setup

- **One master record** with everything you have done.
- **Two or three base versions**, one per kind of role you apply for.
- **One tailored copy per application**, made from a base version.

## Keeping them findable

Name each copy after the company and role, and tag base versions by kind of role. When a recruiter calls, you want the exact version you sent.

## In Curri

Your profile is the master record. My CVs holds every version, with search, tags, favorites, its status and how many applications used it.

For the full workflow, read [how to tailor your resume to a job description without starting over](/blog/how-to-tailor-your-resume-to-a-job-description).`,
  },
  {
    slug: 'bullet-points-into-results',
    title:
      'Turning Bullet Points Into Results: A Before-and-After Guide for Junior Developers Rewriting Their First Resume',
    description:
      'How to rewrite task-shaped resume bullets so they lead with outcomes, with examples from a junior developer resume.',
    excerpt:
      'Most first resumes list tasks. Recruiters look for results. Here is how to turn one into the other without inventing anything.',
    daysAgo: 33,
    coverImage: 'chat-history.jpg',
    images: [
      {
        file: 'chat-history.jpg',
        alt: "Curri's chat history listing past conversations: tailoring a CV, rewriting a CV's bullets and importing a resume",
      },
    ],
    bodyMarkdown: `Most first resumes list tasks. Recruiters look for results.

## The pattern

**Result, then how.** Start with what changed, then say what you did.

| Before | After |
| --- | --- |
| Worked on website performance | Cut page load times by 30% with image optimization and lazy loading |
| Made sites accessible | Brought client sites to WCAG 2.1 AA compliance |
| Built components | Built a component library now shared by 3 client projects |

## Rules

- Only use numbers you can explain in an interview.
- No number? Say who used it or what it replaced.
- One line per bullet when you can.

## Doing it with Curri

Ask the chat to rewrite the bullets of a CV to lead with results. It works from your profile, so start by making sure your numbers are there. Every conversation stays in your chat history.`,
  },
  {
    slug: 'switching-careers-into-tech',
    title: 'Switching Careers Into Tech Without Starting From Zero',
    description:
      'Your first career is evidence, not baggage. How to carry it into a tech resume.',
    excerpt:
      'A career change does not erase what you did before. The trick is translating it into the language of the new field.',
    daysAgo: 38,
    coverImage: 'profile.jpg',
    images: [
      {
        file: 'profile.jpg',
        alt: 'The Profile page in Curri with the About Me section: name, contact details, location, summary and links',
      },
    ],
    bodyMarkdown: `A career change does not erase what you did before. The trick is translating it into the language of the new field.

## Translate, do not delete

- A designer moving into frontend work brings an eye for spacing, type and how people use an interface.
- A teacher moving into product work brings explaining hard things simply.
- Anyone from a customer-facing job brings knowing what users actually struggle with.

## Lead with new proof

Put projects in the new field near the top: a course capstone, a portfolio, something real people used.

## Keep everything in one place

Curri's profile keeps your whole history, old career included, in sections: experience, education, projects, skills and more. Tailored CVs then pick what fits each job, so nothing gets lost.

See how the [resume builder](/features/resume-builder) uses your profile.`,
  },
  {
    slug: 'keep-a-job-search-log',
    title: 'Keep a Job Search Log You Will Actually Use',
    description:
      'Track every application in one place, by stage, so nothing slips and you can see what is working.',
    excerpt:
      'A job search with twenty open applications is a small project. A log by stage keeps it from turning into a mess.',
    daysAgo: 43,
    coverImage: null,
    images: [{ file: 'applications.jpg', alt: APPLICATIONS_ALT }],
    bodyMarkdown: `A job search with twenty open applications is a small project. A log by stage keeps it from turning into a mess.

## What to record

- Company, role and where you found it.
- The resume version you sent.
- The stage: applied, interviewing, offer or closed.
- Your next step and its date.
- A contact name, if you have one.

## What it tells you

After a few weeks the log shows patterns: which kinds of roles reply, where you stall, and whether a resume version works better than another.

## In Curri

The Applications page is that log: a board by stage, a list for bulk changes, a summary chart of your search and the follow-ups that need attention.

![${APPLICATIONS_ALT}](images/applications.jpg)`,
  },
  {
    slug: 'prepare-for-a-technical-interview',
    title: 'How to Prepare for a Technical Interview in One Week',
    description:
      'A day-by-day plan for the week before a technical interview, from the job description to the questions you ask.',
    excerpt:
      'A week is enough to prepare well if you spend it on the right things. Here is a day-by-day plan.',
    daysAgo: 49,
    coverImage: 'my-cvs.jpg',
    images: [
      {
        file: 'my-cvs.jpg',
        alt: 'The My CVs page in Curri with four CVs, their status, seniority, tags and number of applications',
      },
    ],
    bodyMarkdown: `A week is enough to prepare well if you spend it on the right things.

## The plan

1. **Day 1:** reread the job description and the resume you sent.
2. **Day 2:** pick three projects you can explain in depth.
3. **Days 3 and 4:** practice problems in the stack the job uses.
4. **Day 5:** prepare stories for the common questions: a hard bug, a disagreement, a mistake.
5. **Day 6:** write the questions you will ask them.
6. **Day 7:** rest, and check the logistics.

## Know your own resume

Every line you sent is fair game. Find the exact version you used for this company in My CVs before day 1.

## Practice out loud

You can also ask Curri's chat for interview preparation, such as likely questions for the role. Read more about [career coaching in Curri](/features/career-coaching).`,
  },
  {
    slug: 'cover-letters-short-specific',
    title: 'Cover Letters: Short, Specific and Sometimes Optional',
    description:
      'When a cover letter helps, when it does not, and a short structure for the ones you write.',
    excerpt:
      'Many recruiters skim cover letters, and some skip them. When you do write one, make every sentence specific.',
    daysAgo: 56,
    coverImage: null,
    images: [],
    bodyMarkdown: `Many recruiters skim cover letters, and some skip them. When you do write one, make every sentence specific.

## When it helps

- The posting asks for one.
- You are changing careers and need to connect the dots.
- You have a real link to the company or a referral to mention.

## A short structure

1. **Why this role:** one sentence that could only be about this company.
2. **Why you:** two pieces of proof from your resume, matched to the posting.
3. **Close:** what you would like to talk about next.

> If a sentence could go in a letter to any company, cut it.

## Start from the resume

A tailored resume does most of the work: the letter only connects it to the job. Start with the [resume builder](/features/resume-builder), and see [pricing](/pricing) for what it costs.`,
  },
];
