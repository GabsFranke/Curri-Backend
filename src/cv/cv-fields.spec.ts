import { readFileSync } from 'fs';
import { join } from 'path';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import {
  CV_ARRAY_SECTION_KEYS,
  CV_FIELD_PATHS,
  CV_LEAF_FIELDS,
  CV_SECTION_KEYS,
  CV_SECTION_KINDS,
  CV_SINGLETON_SECTION_KEYS,
} from './cv-fields';

// The validator's path list as it stood before it was derived from the
// schema (zodSchemaToPaths over CvPreviewContentSchema, 78 paths).
const PATHS_BEFORE_DERIVING = [
  'section_metadata.about_me.title',
  'section_metadata.summary.title',
  'section_metadata.experience.title',
  'section_metadata.education.title',
  'section_metadata.projects.title',
  'section_metadata.skills.title',
  'section_metadata.certifications.title',
  'section_metadata.awards.title',
  'section_metadata.publications.title',
  'section_metadata.volunteer_experience.title',
  'section_metadata.languages.title',
  'about_me.full_name',
  'about_me.target_job_title',
  'about_me.email',
  'about_me.phone',
  'about_me.address',
  'about_me.links.*.key',
  'about_me.links.*.value',
  'summary',
  'experience.*.id',
  'experience.*.job_title',
  'experience.*.company_name',
  'experience.*.location',
  'experience.*.start_date',
  'experience.*.end_date',
  'experience.*.description',
  'experience.*.highlights.*',
  'education.*.id',
  'education.*.institution_name',
  'education.*.degree_name',
  'education.*.field_of_study',
  'education.*.start_date',
  'education.*.end_date',
  'education.*.gpa',
  'education.*.description',
  'projects.*.id',
  'projects.*.project_name',
  'projects.*.role',
  'projects.*.project_url',
  'projects.*.repository_url',
  'projects.*.start_date',
  'projects.*.end_date',
  'projects.*.description',
  'projects.*.technologies_used.*',
  'projects.*.highlights.*',
  'skills.summary_text',
  'skills.categorized.*.id',
  'skills.categorized.*.category_name',
  'skills.categorized.*.skill_list.*',
  'certifications.*.id',
  'certifications.*.name',
  'certifications.*.issuing_organization',
  'certifications.*.credential_id',
  'certifications.*.credential_url',
  'certifications.*.date_obtained',
  'certifications.*.expiration_date',
  'awards.*.id',
  'awards.*.name',
  'awards.*.awarding_body',
  'awards.*.date_awarded',
  'awards.*.description',
  'publications.*.id',
  'publications.*.title',
  'publications.*.publisher_or_conference',
  'publications.*.publication_date',
  'publications.*.url',
  'publications.*.description',
  'volunteer_experience.*.id',
  'volunteer_experience.*.organization_name',
  'volunteer_experience.*.role',
  'volunteer_experience.*.cause',
  'volunteer_experience.*.start_date',
  'volunteer_experience.*.end_date',
  'volunteer_experience.*.description',
  'volunteer_experience.*.highlights.*',
  'languages.*.id',
  'languages.*.language_name',
  'languages.*.proficiency',
];

// The default outline of template-composition.service.ts before it used
// cv-fields.ts.
const COMPOSITION_ORDER = [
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
];

const DATA_PATHS_DOC = readFileSync(
  join(__dirname, '../agent/curri/skills/template/references/data-paths.md'),
  'utf8',
);

/** True when some item reached through the pattern holds a non-empty value. */
function hasValue(data: unknown, segments: string[]): boolean {
  if (data === null || data === undefined) return false;
  if (segments.length === 0) {
    return typeof data === 'string' ? data.trim() !== '' : true;
  }
  const [head, ...rest] = segments;
  if (head === '*') {
    return Array.isArray(data) && data.some((item) => hasValue(item, rest));
  }
  return hasValue((data as Record<string, unknown>)[head], rest);
}

/**
 * data-paths.md lists a field either by its full path, or under its list
 * item path as in "- `experience.*`: `job_title`, `highlights.*`".
 */
function isInDoc(path: string): boolean {
  if (DATA_PATHS_DOC.includes(`\`${path}\``)) return true;
  const star = path.indexOf('*');
  if (star === -1) return false;
  const item = path.slice(0, star + 1);
  const field = path.slice(star + 2);
  return DATA_PATHS_DOC.split('\n').some(
    (line) => line.includes(`\`${item}\`:`) && line.includes(`\`${field}\``),
  );
}

describe('cv-fields', () => {
  describe('CV_FIELD_PATHS', () => {
    it('is the 78 paths the section validator accepted before', () => {
      expect(PATHS_BEFORE_DERIVING).toHaveLength(78);
      // No intentional differences: the derived list equals the old one in
      // content and order.
      expect([...CV_FIELD_PATHS]).toEqual(PATHS_BEFORE_DERIVING);
    });
  });

  describe('CV_SECTION_KEYS', () => {
    it('has 11 entries in the composition order', () => {
      expect(CV_SECTION_KEYS).toHaveLength(11);
      expect([...CV_SECTION_KEYS]).toEqual(COMPOSITION_ORDER);
    });

    it('splits into list sections and single ones', () => {
      expect([...CV_ARRAY_SECTION_KEYS]).toEqual([
        'experience',
        'education',
        'projects',
        'certifications',
        'awards',
        'publications',
        'volunteer_experience',
        'languages',
      ]);
      expect([...CV_SINGLETON_SECTION_KEYS]).toEqual([
        'about_me',
        'summary',
        'skills',
      ]);
      expect(Object.keys(CV_SECTION_KINDS)).toEqual(COMPOSITION_ORDER);
    });
  });

  describe('CV_LEAF_FIELDS', () => {
    it('leaves out section titles and item ids', () => {
      expect(CV_LEAF_FIELDS).toHaveLength(58);
      expect(
        CV_LEAF_FIELDS.some((p) => p.startsWith('section_metadata.')),
      ).toBe(false);
      expect(CV_LEAF_FIELDS.some((p) => p.endsWith('.id'))).toBe(false);
    });
  });

  // These two fail when a field is added to the schema but not finished.
  describe('every leaf field is fully added', () => {
    it.each([...CV_LEAF_FIELDS])('data-paths.md lists %s', (path) => {
      expect(isInDoc(path)).toBe(true);
    });

    it.each([...CV_LEAF_FIELDS])(
      'DEFAULT_PLACEHOLDER_DATA has a value for %s',
      (path) => {
        expect(hasValue(DEFAULT_PLACEHOLDER_DATA, path.split('.'))).toBe(true);
      },
    );
  });
});
