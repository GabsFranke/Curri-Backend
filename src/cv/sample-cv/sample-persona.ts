import type { CvPreviewContentType } from '../../agent/schemas/cv-preview-content.schema';

/** A persona's CV: every section filled, so any section switched on shows something. */
export type SamplePersonaCv = Omit<
  CvPreviewContentType,
  | 'section_metadata'
  | 'projects'
  | 'certifications'
  | 'awards'
  | 'publications'
  | 'volunteer_experience'
  | 'languages'
> &
  Required<
    Pick<
      CvPreviewContentType,
      | 'projects'
      | 'certifications'
      | 'awards'
      | 'publications'
      | 'volunteer_experience'
      | 'languages'
    >
  >;

/**
 * A made-up person whose CV fills the previews of templates. Their photo is
 * `cv/assets/personas/<id>.webp` (480 by 600); the silhouette shows until it
 * is there.
 */
export interface SamplePersona {
  /** kebab-case of the full name: the portrait's file name and the id the editor sends. */
  id: string;
  /** What their photo should show (age, looks, clothes), to choose one by. Never shown. */
  portrait: string;
  cv: SamplePersonaCv;
}
