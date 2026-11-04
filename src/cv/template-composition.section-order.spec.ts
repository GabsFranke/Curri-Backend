import * as Handlebars from 'handlebars';
import { TemplateCompositionService } from './template-composition.service';
import { HandlebarsService } from './handlebars.service';
import { StyleGenerationService } from './style-generation.service';
import { PrismaService } from '../database/prisma.service';
import { DEFAULT_PLACEHOLDER_DATA } from './constants/placeholder-data';
import { bindTemplateSource } from './template-binder';
import { ats_corporateData } from '../../prisma/seed_data/templates/ats-corporate';
import { ats_modernData } from '../../prisma/seed_data/templates/ats-modern';
import { classic_columnarData } from '../../prisma/seed_data/templates/classic-columnar';
import { classic_harmonyData } from '../../prisma/seed_data/templates/classic-harmony';
import { classic_professionalData } from '../../prisma/seed_data/templates/classic-professional';
import { corporate_creative_fusionData } from '../../prisma/seed_data/templates/corporate-creative-fusion';
import { modern_professionalData } from '../../prisma/seed_data/templates/modern-professional';
import { the_executiveData } from '../../prisma/seed_data/templates/the-executive';

interface SeedTemplate {
  seed_key: string;
  layout_html: string;
  sections: Record<string, string>;
}

const SEED_TEMPLATES: SeedTemplate[] = [
  ats_corporateData,
  ats_modernData,
  classic_columnarData,
  classic_harmonyData,
  classic_professionalData,
  corporate_creative_fusionData,
  modern_professionalData,
  the_executiveData,
];

/**
 * Composition before section runs: each placeholder replaced in place. The
 * parts are bound first, as composition does, so only the runs differ.
 */
function composeInPlace(template: SeedTemplate): string {
  const sections: Record<string, string> = {};
  for (const [name, content] of Object.entries(template.sections)) {
    sections[name] = bindTemplateSource(content);
  }
  return bindTemplateSource(template.layout_html).replace(
    /\{\{#>\s*section\s+"(\w+)"\s*\}\}\{\{\/section\}\}/g,
    (_placeholder, name: string) =>
      `{{#render_section "${name}"}}${sections[name]?.trim() ? sections[name] : ''}{{/render_section}}`,
  );
}

/** The same page whatever the whitespace between tags. */
const normalize = (html: string) =>
  html.replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();

/** The section keys of the page, in the order their sections appear. */
const sectionOrder = (html: string) =>
  [...html.matchAll(/data-path="section_metadata\.(\w+)\.title"/g)].map(
    (match) => match[1],
  );

describe('TemplateCompositionService section runs', () => {
  let service: TemplateCompositionService;
  let findUnique: jest.Mock;

  beforeAll(() => {
    // Registers the helpers, ordered_sections among them, on Handlebars.
    new HandlebarsService();
  });

  beforeEach(() => {
    findUnique = jest.fn();
    service = new TemplateCompositionService(
      { template: { findUnique } } as unknown as PrismaService,
      new HandlebarsService(),
      {
        generateFontImports: () => '',
        generateCssFromVariables: () => '',
        flattenStyleVariables: () => ({}),
      } as unknown as StyleGenerationService,
    );
  });

  const compose = async (template: SeedTemplate) => {
    findUnique.mockResolvedValue({
      id: template.seed_key,
      style_variables: {},
      global_css: '',
      section_css: {},
      ...template,
    });
    return (await service.composeTemplate(template.seed_key)).html;
  };

  const render = (html: string, data: Record<string, unknown>) =>
    Handlebars.compile(html)(data);

  it.each(SEED_TEMPLATES.map((template) => [template.seed_key, template]))(
    '%s renders as before when the CV has no section order',
    async (_key, template) => {
      const html = await compose(template);
      const before = render(composeInPlace(template), DEFAULT_PLACEHOLDER_DATA);

      expect(normalize(render(html, DEFAULT_PLACEHOLDER_DATA))).toBe(
        normalize(before),
      );
      expect(
        normalize(
          render(html, { ...DEFAULT_PLACEHOLDER_DATA, section_order: [] }),
        ),
      ).toBe(normalize(before));
      expect(sectionOrder(before).length).toBeGreaterThan(3);
    },
  );

  it('renders a one-column template in the CV order, unlisted sections after in the template order', async () => {
    const html = await compose(ats_modernData);
    const page = render(html, {
      ...DEFAULT_PLACEHOLDER_DATA,
      section_order: ['skills', 'summary', 'experience'],
    });

    expect(sectionOrder(page)).toEqual([
      'skills',
      'summary',
      'experience',
      'education',
      'projects',
      'certifications',
      'awards',
      'publications',
      'volunteer_experience',
      'languages',
    ]);
  });

  it('reorders a two-column template within each column', async () => {
    const html = await compose(classic_harmonyData);
    const page = render(html, {
      ...DEFAULT_PLACEHOLDER_DATA,
      // languages is in the side column, experience in the main one
      section_order: ['languages', 'experience', 'skills', 'summary'],
    });
    const main = page.slice(
      page.indexOf('class="main-column"'),
      page.indexOf('class="side-column"'),
    );
    const side = page.slice(page.indexOf('class="side-column"'));

    expect(sectionOrder(side)).toEqual([
      'languages',
      'skills',
      'certifications',
      'awards',
      'publications',
    ]);
    expect(sectionOrder(main)).toEqual([
      'experience',
      'summary',
      'education',
      'projects',
      'volunteer_experience',
    ]);
  });

  it('keeps comments between sections with the section that follows them', async () => {
    const html = await compose(classic_columnarData);
    const page = render(html, {
      ...DEFAULT_PLACEHOLDER_DATA,
      section_order: ['experience', 'summary'],
    });

    expect(page.indexOf('<!-- Work Experience Section -->')).toBeLessThan(
      page.indexOf('data-path="section_metadata.experience.title"'),
    );
    expect(
      page.indexOf('data-path="section_metadata.experience.title"'),
    ).toBeLessThan(page.indexOf('data-path="section_metadata.summary.title"'));
  });

  it('still hides a section the CV turned off', async () => {
    const html = await compose(ats_modernData);
    const page = render(html, {
      ...DEFAULT_PLACEHOLDER_DATA,
      section_visibility: {
        ...DEFAULT_PLACEHOLDER_DATA.section_visibility,
        summary: false,
      },
      section_order: ['summary', 'skills'],
    });

    expect(sectionOrder(page)[0]).toBe('skills');
    expect(sectionOrder(page)).not.toContain('summary');
  });

  it('gives a section placed in two runs a partial in each, so each run renders its own', async () => {
    const html = await compose({
      seed_key: 'twice',
      layout_html:
        '<aside>{{#> section "skills"}}{{/section}}<!-- side -->{{#> section "experience"}}{{/section}}</aside>' +
        '<main>{{#> section "summary"}}{{/section}}<!-- main -->{{#> section "experience"}}{{/section}}</main>',
      sections: {
        skills: '<p>Skills</p>',
        summary: '<p>Summary</p>',
        experience: '<p>Experience</p>',
      },
    });
    const page = render(html, {
      ...DEFAULT_PLACEHOLDER_DATA,
      section_order: ['experience'],
    });
    const side = page.slice(0, page.indexOf('<main>'));
    const main = page.slice(page.indexOf('<main>'));

    expect(html).toContain('{{#*inline "cv_section_experience_0"}}');
    expect(html).toContain('{{#*inline "cv_section_experience_1"}}');
    expect(normalize(side)).toBe(
      '<aside><!-- side --><p>Experience</p><p>Skills</p></aside>',
    );
    expect(normalize(main)).toBe(
      '<main><!-- main --><p>Experience</p><p>Summary</p></main>',
    );
  });

  it('keeps about_me where the template puts it in a run, even when the CV order omits it', async () => {
    const html = await compose({
      seed_key: 'with-header',
      layout_html:
        '<main>{{#> section "about_me"}}{{/section}}{{#> section "summary"}}{{/section}}{{#> section "experience"}}{{/section}}</main>',
      sections: {
        about_me: '<p>Header</p>',
        summary: '<p>Summary</p>',
        experience: '<p>Experience</p>',
      },
    });

    expect(html).toContain('ordered_sections "about_me,summary,experience"');
    expect(
      normalize(
        render(html, {
          ...DEFAULT_PLACEHOLDER_DATA,
          section_order: ['experience', 'summary'],
        }),
      ),
    ).toBe('<main><p>Header</p><p>Experience</p><p>Summary</p></main>');
  });

  it('leaves a section placed alone, and placeholders split by markup, in place', async () => {
    const html = await compose(corporate_creative_fusionData);

    // about_me sits alone in the header: no run, no partial.
    expect(html).not.toContain('cv_section_about_me');
    // The main column and the sidebar are two runs.
    expect(html.match(/\{\{#each \(ordered_sections/g)).toHaveLength(2);
    expect(html).toContain(
      'ordered_sections "summary,experience,education,projects,awards,publications,volunteer_experience"',
    );
    expect(html).toContain(
      'ordered_sections "skills,languages,certifications"',
    );
  });
});
