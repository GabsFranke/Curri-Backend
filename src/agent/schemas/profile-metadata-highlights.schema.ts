import { z } from 'zod';

// Schema for section types that support metadata and highlights
export const sectionTypeSchema = z.enum([
  'experience',
  'education',
  'projects',
  'certifications',
  'awards',
  'publications',
  'volunteer',
]);

export type SectionType = z.infer<typeof sectionTypeSchema>;
