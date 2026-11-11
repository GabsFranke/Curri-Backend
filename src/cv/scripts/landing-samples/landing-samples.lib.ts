import type { SamplePersonaCv } from '../../sample-cv/sample-persona';
import { buildSampleCv, findPersona } from '../../sample-cv/sample-cv';
import type { LandingPart, LandingSample } from './samples';

/** Stands for the portrait's data URI in the frames; the page puts the photo back. */
export const PHOTO_TOKEN = '__CURRI_SAMPLE_PHOTO__';

/** The tool a write's chat row shows, as in a real run. */
export type LandingTool =
  | 'update_about_me'
  | 'update_summary'
  | 'add_experience_item'
  | 'add_education_item'
  | 'add_certification_item'
  | 'add_skill_category';

/** A chat row of the session: the tool call Curri makes for one write. */
export interface LandingChatRow {
  tool: LandingTool;
  label: string;
  input: Record<string, unknown>;
}

type FinalCv = Omit<SamplePersonaCv, 'about_me'> & {
  about_me: SamplePersonaCv['about_me'] & { photo: string };
  section_visibility: Record<string, boolean>;
};

const TOOLS: Record<LandingPart['section'], LandingTool> = {
  about_me: 'update_about_me',
  summary: 'update_summary',
  experience: 'add_experience_item',
  education: 'add_education_item',
  certifications: 'add_certification_item',
  skills: 'add_skill_category',
};

/** The CV the session ends with: the persona tailored, as the app renders a sample. */
export function landingFinalCv(sample: LandingSample): FinalCv {
  const persona = findPersona(sample.persona);
  if (!persona) throw new Error(`Unknown persona "${sample.persona}"`);
  return buildSampleCv(
    { id: persona.id, cv: sample.tailor(persona.cv) },
    { section_visibility: sample.section_visibility },
  ) as unknown as FinalCv;
}

/** The persona's portrait as a data URI. */
export function landingPhoto(sample: LandingSample): string {
  return landingFinalCv(sample).about_me.photo;
}

/** A CV with nothing written: the same sections shown, every part empty. */
function emptyFrame(final: FinalCv): Record<string, unknown> {
  return {
    ...final,
    about_me: {},
    summary: '',
    experience: [],
    education: [],
    projects: [],
    certifications: [],
    awards: [],
    publications: [],
    volunteer_experience: [],
    languages: [],
    skills: { categorized: [] },
  };
}

/** The item a part points at in the final CV; throws on an index outside it. */
function itemOf<T>(items: T[], index: number, part: LandingPart): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`No ${part.section} item at index ${index}`);
  }
  return item;
}

/** The frame with one write applied; the frame given is left as it was. */
function applyPart(
  frame: Record<string, unknown>,
  final: FinalCv,
  part: LandingPart,
): Record<string, unknown> {
  switch (part.section) {
    case 'about_me':
      return { ...frame, about_me: final.about_me };
    case 'summary':
      return { ...frame, summary: final.summary };
    case 'experience':
      return {
        ...frame,
        experience: [
          ...(frame.experience as unknown[]),
          itemOf(final.experience, part.index, part),
        ],
      };
    case 'education':
      return {
        ...frame,
        education: [
          ...(frame.education as unknown[]),
          itemOf(final.education, part.index, part),
        ],
      };
    case 'certifications':
      return {
        ...frame,
        certifications: [
          ...(frame.certifications as unknown[]),
          itemOf(final.certifications, part.index, part),
        ],
      };
    case 'skills': {
      const skills = frame.skills as {
        summary_text?: string | null;
        categorized: unknown[];
      };
      const category = itemOf(final.skills.categorized ?? [], part.index, part);
      return {
        ...frame,
        skills: {
          ...skills,
          ...(part.index === 0 && final.skills.summary_text != null
            ? { summary_text: final.skills.summary_text }
            : {}),
          categorized: [...skills.categorized, category],
        },
      };
    }
  }
}

/**
 * The render data of every frame: frame 0 is the CV with nothing written, and
 * frame k has the first k writes applied, so there is one frame more than writes.
 */
export function landingFrames(
  sample: LandingSample,
): Record<string, unknown>[] {
  const final = landingFinalCv(sample);
  const frames = [emptyFrame(final)];
  for (const write of sample.writes) {
    frames.push(applyPart(frames[frames.length - 1], final, write.part));
  }
  return frames;
}

/** A copy of an item without its id: the real tools take items without one. */
function withoutId<T extends { id?: string }>(item: T): Omit<T, 'id'> {
  const rest: Record<string, unknown> = { ...item };
  delete rest.id;
  return rest as Omit<T, 'id'>;
}

/** The chat rows, one for each write: the tool call as Curri makes it. */
export function landingChatRows(sample: LandingSample): LandingChatRow[] {
  const final = landingFinalCv(sample);
  return sample.writes.map(({ label, part }) => {
    const tool = TOOLS[part.section];
    let input: Record<string, unknown>;
    switch (part.section) {
      case 'about_me': {
        const aboutMe: Record<string, unknown> = { ...final.about_me };
        delete aboutMe.photo;
        input = { about_me: aboutMe };
        break;
      }
      case 'summary':
        input = { summary: final.summary };
        break;
      case 'experience':
        input = {
          experience_item: withoutId(
            itemOf(final.experience, part.index, part),
          ),
        };
        break;
      case 'education':
        input = {
          education_item: withoutId(itemOf(final.education, part.index, part)),
        };
        break;
      case 'certifications':
        input = {
          certification_item: withoutId(
            itemOf(final.certifications, part.index, part),
          ),
        };
        break;
      case 'skills': {
        const { category_name, skill_list } = itemOf(
          final.skills.categorized ?? [],
          part.index,
          part,
        );
        input = { skill_category: { category_name, skill_list } };
        break;
      }
    }
    return { tool, label, input: { ...input, user_facing_msg: label } };
  });
}
