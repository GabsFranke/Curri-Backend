import {
  SAMPLE_SECTION_VISIBILITY,
  findPersona,
} from '../../sample-cv/sample-cv';
import { defaultSectionTitles } from '../../cv-language';
import {
  landingChatRows,
  landingFinalCv,
  landingFrames,
  landingPhoto,
  landingWrites,
} from './landing-samples.lib';
import { LANDING_LOCALE_TEXT } from './locales';
import { LANDING_SAMPLES } from './samples';

const LIST_SECTIONS = [
  'projects',
  'awards',
  'publications',
  'volunteer_experience',
  'languages',
] as const;

interface Frame {
  about_me: Record<string, unknown>;
  summary: string;
  experience: { id: string }[];
  education: { id: string }[];
  certifications: { id: string }[];
  skills: {
    summary_text?: string | null;
    categorized: { category_name: string }[];
  };
  section_visibility: Record<string, boolean>;
}

describe.each(LANDING_SAMPLES)('landing sample $persona', (sample) => {
  const final = landingFinalCv(sample);
  const frames = landingFrames(sample) as unknown as Frame[];

  it('has one frame more than writes', () => {
    expect(frames).toHaveLength(sample.writes.length + 1);
  });

  it('starts with nothing written and no photo', () => {
    const [first] = frames;
    expect(first.about_me).toEqual({});
    expect(first.summary).toBe('');
    expect(first.experience).toEqual([]);
    expect(first.education).toEqual([]);
    expect(first.certifications).toEqual([]);
    expect(first.skills).toEqual({ categorized: [] });
    for (const key of LIST_SECTIONS) {
      expect((first as unknown as Record<string, unknown>)[key]).toEqual([]);
    }
    expect(JSON.stringify(first)).not.toContain('data:image');
  });

  it('adds exactly the first k parts in frame k, in the order written', () => {
    sample.writes.forEach((_write, i) => {
      const frame = frames[i + 1];
      const done = sample.writes.slice(0, i + 1).map((w) => w.part);
      const count = (section: string) =>
        done.filter((part) => part.section === section).length;
      const ids = (section: 'experience' | 'education' | 'certifications') =>
        done.flatMap((part) =>
          part.section === section ? [final[section][part.index].id] : [],
        );

      expect(frame.experience.map((item) => item.id)).toEqual(
        ids('experience'),
      );
      expect(frame.education.map((item) => item.id)).toEqual(ids('education'));
      expect(frame.certifications.map((item) => item.id)).toEqual(
        ids('certifications'),
      );
      expect(frame.skills.categorized.map((c) => c.category_name)).toEqual(
        done.flatMap((part) =>
          part.section === 'skills'
            ? [final.skills.categorized![part.index].category_name]
            : [],
        ),
      );
      expect(frame.summary === '').toBe(count('summary') === 0);
      expect('full_name' in frame.about_me).toBe(count('about_me') > 0);
    });
  });

  it('shows the photo from the about_me write on', () => {
    const photo = landingPhoto(sample);
    expect(photo).toMatch(/^data:image\//);
    const first = sample.writes.findIndex((w) => w.part.section === 'about_me');
    expect(first).toBeGreaterThanOrEqual(0);
    frames.forEach((frame, k) => {
      expect(frame.about_me.photo === photo).toBe(k > first);
    });
  });

  it('brings the skills summary text with the first skills write only', () => {
    const first = sample.writes.findIndex((w) => w.part.section === 'skills');
    frames.forEach((frame, k) => {
      expect('summary_text' in frame.skills).toBe(
        k > first && final.skills.summary_text != null,
      );
    });
  });

  it('keeps the same section visibility in every frame', () => {
    const expected = {
      ...SAMPLE_SECTION_VISIBILITY,
      ...sample.section_visibility,
    };
    for (const frame of frames) {
      expect(frame.section_visibility).toEqual(expected);
    }
  });

  it('ends with the tailored CV', () => {
    const last = frames[frames.length - 1];
    expect(last.about_me).toEqual(final.about_me);
    expect(last.summary).toBe(final.summary);
    expect(last.experience).toEqual(final.experience);
    expect(last.education).toEqual(final.education);
    expect(last.skills).toEqual(final.skills);
  });

  it('has one chat row for each write, shaped like the real tool call', () => {
    const rows = landingChatRows(sample);
    expect(rows).toHaveLength(sample.writes.length);
    rows.forEach((row, i) => {
      const { part, label } = sample.writes[i];
      expect(row.label).toBe(label);
      expect(row.input.user_facing_msg).toBe(label);
      const { user_facing_msg: _msg, ...input } = row.input;
      switch (part.section) {
        case 'about_me':
          expect(row.tool).toBe('update_about_me');
          expect(Object.keys(input)).toEqual(['about_me']);
          expect(JSON.stringify(input)).not.toContain('photo');
          expect(input.about_me).toMatchObject({
            full_name: final.about_me.full_name,
          });
          break;
        case 'summary':
          expect(row.tool).toBe('update_summary');
          expect(input).toEqual({ summary: final.summary });
          break;
        case 'experience':
          expect(row.tool).toBe('add_experience_item');
          expect(Object.keys(input)).toEqual(['experience_item']);
          expect(input.experience_item).not.toHaveProperty('id');
          expect(input.experience_item).toMatchObject({
            company_name: final.experience[part.index].company_name,
          });
          break;
        case 'education':
          expect(row.tool).toBe('add_education_item');
          expect(Object.keys(input)).toEqual(['education_item']);
          expect(input.education_item).not.toHaveProperty('id');
          break;
        case 'certifications':
          expect(row.tool).toBe('add_certification_item');
          expect(Object.keys(input)).toEqual(['certification_item']);
          expect(input.certification_item).not.toHaveProperty('id');
          break;
        case 'skills': {
          const category = final.skills.categorized![part.index];
          expect(row.tool).toBe('add_skill_category');
          expect(input).toEqual({
            skill_category: {
              category_name: category.category_name,
              skill_list: category.skill_list,
            },
          });
          break;
        }
      }
    });
  });

  it('writes every item of the visible sections exactly once', () => {
    const visible = (section: string) =>
      final.section_visibility[section] === true;
    const times = (section: string) =>
      sample.writes.filter((w) => w.part.section === section).length;
    const indexes = (section: string) =>
      sample.writes
        .flatMap((w) => (w.part.section === section ? [w.part] : []))
        .map((part) => ('index' in part ? part.index : -1))
        .sort((a, b) => a - b);
    const range = (length: number) => Array.from({ length }, (_, i) => i);

    expect(times('about_me')).toBe(1);
    expect(times('summary')).toBe(1);
    expect(indexes('experience')).toEqual(range(final.experience.length));
    expect(indexes('education')).toEqual(range(final.education.length));
    expect(indexes('skills')).toEqual(
      range((final.skills.categorized ?? []).length),
    );
    expect(indexes('certifications')).toEqual(
      visible('certifications') ? range(final.certifications.length) : [],
    );
    for (const key of LIST_SECTIONS) expect(visible(key)).toBe(false);
  });

  it('is the same on every call', () => {
    expect(JSON.stringify(landingFrames(sample))).toBe(JSON.stringify(frames));
    expect(JSON.stringify(landingChatRows(sample))).toBe(
      JSON.stringify(landingChatRows(sample)),
    );
  });
});

describe('English tailoring', () => {
  it('keeps the wording it had', () => {
    const [arjun, amara] = LANDING_SAMPLES.map((sample) =>
      landingFinalCv(sample),
    );
    expect(arjun.about_me.target_job_title).toBe(
      'Senior Backend Engineer, Payments',
    );
    expect(arjun.experience[0].highlights?.[1]).toBe(
      'Led the move from a shared PostgreSQL instance to per-service databases with zero downtime',
    );
    expect(arjun.skills.categorized?.[2].skill_list).toEqual([
      'Kubernetes',
      'AWS',
      'Docker',
      'Terraform',
      'Prometheus',
      'Grafana',
    ]);
    expect(
      amara.skills.categorized?.map((category) => category.category_name),
    ).toEqual([
      'Critical Care',
      'Monitoring & Devices',
      'Leadership',
      'Systems & Documentation',
    ]);
    expect(amara.skills.categorized?.[0].skill_list[0]).toBe(
      'Post-cardiac surgery care',
    );
  });
});

describe.each(Object.keys(LANDING_LOCALE_TEXT))(
  'landing samples in %s',
  (locale) => {
    describe.each(LANDING_SAMPLES)('$persona', (sample) => {
      const text = LANDING_LOCALE_TEXT[locale][sample.persona];
      const english = landingFinalCv(sample);
      const final = landingFinalCv(sample, locale);
      const persona = findPersona(sample.persona)!;

      it('has a text, and a chat row text for every write', () => {
        expect(text).toBeDefined();
        expect(text.labels).toHaveLength(sample.writes.length);
        expect(new Set(text.labels).size).toBe(text.labels.length);
        expect(landingWrites(sample, locale).map((w) => w.part)).toEqual(
          sample.writes.map((w) => w.part),
        );
      });

      it('is the persona in the language, tailored in the same shape as the English', () => {
        const render = final as unknown as Record<string, unknown>;
        expect(render.cv_language).toBe(locale);
        expect(render.section_metadata).toEqual(defaultSectionTitles(locale));
        expect(final.about_me.full_name).toBe(persona.cv.about_me.full_name);
        expect(final.about_me.target_job_title).toBe(text.target_job_title);
        expect(final.summary).toBe(text.summary);
        expect(final.summary).not.toBe(english.summary);
        expect(final.section_visibility).toEqual(english.section_visibility);
        expect(final.experience.map((role) => role.id)).toEqual(
          english.experience.map((role) => role.id),
        );
        expect(final.experience.map((role) => role.company_name)).toEqual(
          english.experience.map((role) => role.company_name),
        );
        expect(final.experience.map((role) => role.highlights?.length)).toEqual(
          english.experience.map((role) => role.highlights?.length),
        );
        expect(final.education.map((item) => item.id)).toEqual(
          english.education.map((item) => item.id),
        );
        expect(final.certifications.map((item) => item.id)).toEqual(
          english.certifications.map((item) => item.id),
        );
      });

      it('reorders the own skills of the persona like the English', () => {
        expect(final.skills.categorized?.map((c) => c.id)).toEqual(
          english.skills.categorized?.map((c) => c.id),
        );
        expect(
          final.skills.categorized?.map((c) => c.skill_list.length),
        ).toEqual(english.skills.categorized?.map((c) => c.skill_list.length));
        // Technical names are the same in every language
        final.skills.categorized?.forEach((category, index) => {
          const names = english.skills.categorized![index].skill_list;
          if (category.skill_list.every((skill) => names.includes(skill))) {
            expect(category.skill_list).toEqual(names);
          }
        });
      });

      it('renders every frame in the language, with a chat row in the written text', () => {
        const frames = landingFrames(sample, locale) as unknown as {
          cv_language: string;
        }[];
        expect(frames).toHaveLength(sample.writes.length + 1);
        expect(frames.every((frame) => frame.cv_language === locale)).toBe(
          true,
        );
        const rows = landingChatRows(sample, locale);
        expect(rows.map((row) => row.label)).toEqual(text.labels);
        expect(rows.map((row) => row.tool)).toEqual(
          landingChatRows(sample).map((row) => row.tool),
        );
        expect(
          rows.every((row) => row.input.user_facing_msg === row.label),
        ).toBe(true);
      });

      it('has no em dash', () => {
        expect(JSON.stringify(text)).not.toContain(String.fromCharCode(8212));
      });
    });

    it('is refused for a language with no text', () => {
      expect(() => landingFinalCv(LANDING_SAMPLES[0], 'xx')).toThrow();
      expect(() => landingWrites(LANDING_SAMPLES[0], 'xx')).toThrow();
    });
  },
);
