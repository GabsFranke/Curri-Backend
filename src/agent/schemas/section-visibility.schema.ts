import { z } from 'zod';

/**
 * Zod schema for valid CV section keys.
 * This schema defines the allowed keys for section_visibility.
 * It is used to validate input and to inform the agent of the available sections.
 */
export const SectionVisibilitySchema = z.object({
  about_me: z.boolean(),
  summary: z.boolean(),
  experience: z.boolean(),
  education: z.boolean(),
  projects: z.boolean(),
  skills: z.boolean(),
  certifications: z.boolean(),
  awards: z.boolean(),
  publications: z.boolean(),
  volunteer_experience: z.boolean(),
  languages: z.boolean(),
});

/**
 * A type representing the keys of the SectionVisibilitySchema.
 * Useful for iterating over keys in a type-safe manner.
 */
export type SectionKey = keyof z.infer<typeof SectionVisibilitySchema>;

/**
 * A tuple of all valid section keys as string literals.
 * This is used for Zod enum validation.
 */
export const VALID_SECTION_KEYS_TUPLE = [
  'about_me',
  'summary',
  'experience',
  'education',
  'projects',
  'skills',
  'certifications',
  'awards',
  'publications',
  'volunteer_experience',
  'languages',
] as const;
