import { Test, TestingModule } from '@nestjs/testing';
import { SectionValidationService } from './section-validation.service';
import { AutoFixService } from './auto-fix.service';
import * as fc from 'fast-check';

describe('SectionValidationService', () => {
  let service: SectionValidationService;
  let autoFixService: AutoFixService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SectionValidationService, AutoFixService],
    }).compile();

    service = module.get<SectionValidationService>(SectionValidationService);
    autoFixService = module.get<AutoFixService>(AutoFixService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('validateSection', () => {
    describe('array sections', () => {
      it('should pass validation for valid array section with data-deletable-item and {{@index}}', () => {
        const html = `
          {{#each experience}}
            <div data-deletable-item>
              <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
              <p data-editable data-path="experience.{{@index}}.company_name">{{company_name}}</p>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should fail validation when data-deletable-item is missing', () => {
        const html = `
          {{#each experience}}
            <div>
              <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /missing 'data-deletable-item' attribute/.test(e),
          ),
        ).toBe(true);
      });

      it('should fail validation when {{@index}} is missing in data-path', () => {
        const html = `
          {{#each experience}}
            <div data-deletable-item>
              <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) => /missing {{@index}} placeholder/.test(e)),
        ).toBe(true);
      });

      it('should fail validation when array section has no {{#each}} loop', () => {
        const html = `
          <div>
            <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
          </div>
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /should contain at least one {{#each}} loop/.test(e),
          ),
        ).toBe(true);
      });

      it('should support custom index variables', () => {
        const html = `
          {{#each experience as |exp idx|}}
            <div data-deletable-item>
              <h3 data-editable data-path="experience.{{idx}}.job_title">{{job_title}}</h3>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should fail when multiple root elements in loop without wrapper', () => {
        const html = `
          {{#each experience}}
            <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
            <p data-editable data-path="experience.{{@index}}.company_name">{{company_name}}</p>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /must be wrapped in a single container/.test(e),
          ),
        ).toBe(true);
      });
    });

    describe('singleton sections', () => {
      it('should pass validation for valid singleton section', () => {
        const html = `
          <div>
            <h2 data-editable data-path="summary">{{summary}}</h2>
          </div>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should fail validation when singleton section contains top-level {{#each}} loop', () => {
        const html = `
          <div>
            {{#each experience}}
              <p>{{name}}</p>
            {{/each}}
          </div>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /should not loop over top-level arrays/.test(e),
          ),
        ).toBe(true);
      });

      it('should validate complex singleton section with nested structure', () => {
        const html = `
          <div class="header">
            <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
            <p data-editable data-path="about_me.email">{{about_me.email}}</p>
            <p data-editable data-path="about_me.phone">{{about_me.phone}}</p>
          </div>
        `;

        const result = service.validateSection('header', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('editability contract', () => {
      it('should fail when expression is not wrapped in data-editable element', () => {
        const html = `
          <div>
            <h3>{{job_title}}</h3>
          </div>
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /not wrapped in a data-editable element/.test(e),
          ),
        ).toBe(true);
      });

      it('should pass when all expressions are properly wrapped', () => {
        const html = `
          <div>
            <h3 data-editable data-path="summary">{{summary}}</h3>
          </div>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('Rule of One', () => {
      it('should fail when data-editable element contains multiple expressions', () => {
        const html = `
          <div>
            <p data-editable data-path="summary">{{summary}} - {{about_me.full_name}}</p>
          </div>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /contains 2 expressions.*Rule of One/.test(e),
          ),
        ).toBe(true);
      });

      it('should fail when data-editable element contains no expressions', () => {
        const html = `
          <div>
            <p data-editable data-path="summary">Static text</p>
          </div>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) => /contains no expressions/.test(e)),
        ).toBe(true);
      });

      it('should pass when each data-editable element contains exactly one expression', () => {
        const html = `
          <div>
            <h3 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h3>
            <p data-editable data-path="about_me.email">{{about_me.email}}</p>
          </div>
        `;

        const result = service.validateSection('header', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('data-path validation', () => {
      it('should fail for invalid data-path and provide suggestions', () => {
        const html = `
          <div>
            <h3 data-editable data-path="invalid.path">{{invalid.path}}</h3>
          </div>
        `;

        jest
          .spyOn(autoFixService, 'suggestPaths')
          .mockReturnValue([
            'experience.*.job_title',
            'education.*.degree_name',
          ]);

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            /Invalid data-path="invalid.path".*Did you mean/.test(e),
          ),
        ).toBe(true);
      });

      it('should pass for valid data-paths', () => {
        const html = `
          <div>
            <h3 data-editable data-path="summary">{{summary}}</h3>
          </div>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should normalize paths with {{@index}} before validation', () => {
        const html = `
          {{#each experience}}
            <div data-deletable-item>
              <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('unknown section types', () => {
      it('should add warning for unknown section type but still validate', () => {
        const html = `
          <div>
            <p data-editable data-path="custom.field">{{custom.field}}</p>
          </div>
        `;

        const result = service.validateSection('unknown_section', html);

        expect(
          result.warnings?.some((w) =>
            /Unknown section type: unknown_section/.test(w),
          ),
        ).toBe(true);
      });
    });

    describe('Handlebars control structure handling', () => {
      it('should not treat {{#if}}/{{else}}/{{/if}} keywords as invalid data-paths', () => {
        const html = `
          {{#each experience}}
            <div data-deletable-item>
              <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
              <div class="date-range">
                <span data-editable data-path="experience.{{@index}}.start_date">{{start_date}}</span>
                {{#if end_date}}
                  <span> - </span>
                  <span data-editable data-path="experience.{{@index}}.end_date">{{end_date}}</span>
                {{else}}
                  <span> - Present</span>
                {{/if}}
              </div>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
        // Should not have errors about 'else' being an invalid path
        expect(result.errors.some((e) => e.includes('data-path="else"'))).toBe(
          false,
        );
      });

      it('should skip validation for Handlebars control keywords', () => {
        const html = `
          {{#if summary}}
            <p data-editable data-path="summary">{{summary}}</p>
          {{else}}
            <p>No summary provided</p>
          {{/if}}
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('section_metadata path validation', () => {
      it('should allow section_metadata paths for section titles', () => {
        const html = `
          <h2 data-editable data-path="section_metadata.experience.title">
            {{section_metadata.experience.title}}
          </h2>
          {{#each experience}}
            <div data-deletable-item>
              <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
            </div>
          {{/each}}
        `;

        const result = service.validateSection('experience', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should allow section_metadata in singleton sections', () => {
        const html = `
          <h2 data-editable data-path="section_metadata.summary.title">
            {{section_metadata.summary.title}}
          </h2>
          <p data-editable data-path="summary">{{summary}}</p>
        `;

        const result = service.validateSection('summary', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('singleton section loop restrictions', () => {
      it('should allow nested array loops in header section (about_me.links)', () => {
        const html = `
          <div>
            <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
            {{#each about_me.links}}
              <a data-deletable-item data-editable data-path="about_me.links.{{@index}}.value">{{value}}</a>
            {{/each}}
          </div>
        `;

        const result = service.validateSection('header', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should reject top-level array loops in singleton sections', () => {
        const html = `
          <div>
            {{#each experience}}
              <div data-deletable-item>
                <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
              </div>
            {{/each}}
          </div>
        `;

        const result = service.validateSection('header', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) =>
            e.includes('should not loop over top-level arrays'),
          ),
        ).toBe(true);
      });

      it('should allow nested array loops in skills section (skills.categorized)', () => {
        const html = `
          <div>
            <p data-editable data-path="skills.summary_text">{{skills.summary_text}}</p>
            {{#each skills.categorized}}
              <div data-deletable-item>
                <h4 data-editable data-path="skills.categorized.{{@index}}.category_name">{{category_name}}</h4>
              </div>
            {{/each}}
          </div>
        `;

        const result = service.validateSection('skills', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should require data-deletable-item for nested arrays in singleton sections', () => {
        const html = `
          <div>
            <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
            {{#each about_me.links}}
              <a data-editable data-path="about_me.links.{{@index}}.value">{{value}}</a>
            {{/each}}
          </div>
        `;

        const result = service.validateSection('header', html);

        expect(result.isValid).toBe(false);
        expect(
          result.errors.some((e) => e.includes('data-deletable-item')),
        ).toBe(true);
      });

      it('should pass validation for header without loops', () => {
        const html = `
          <div>
            <h1 data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
            <p data-editable data-path="about_me.email">{{about_me.email}}</p>
            <p data-editable data-path="about_me.phone">{{about_me.phone}}</p>
          </div>
        `;

        const result = service.validateSection('header', html);

        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    /**
     * Feature: template-layout-section-architecture, Property 18: Array section validation completeness
     * Validates: Requirements 4.3
     *
     * Property: For any array section violating deletable-item or index-usage rules,
     * the validator should identify all specific violations
     */
    describe('Property 18: Array section validation completeness', () => {
      it('should identify all violations in array sections across random inputs', () => {
        // Map sections to their valid field names
        const sectionFieldMap: Record<string, string[]> = {
          experience: [
            'job_title',
            'company_name',
            'location',
            'start_date',
            'end_date',
            'description',
          ],
          education: [
            'institution_name',
            'degree_name',
            'field_of_study',
            'start_date',
            'end_date',
            'gpa',
            'description',
          ],
          projects: [
            'project_name',
            'role',
            'project_url',
            'repository_url',
            'start_date',
            'end_date',
            'description',
          ],
          certifications: [
            'name',
            'issuing_organization',
            'credential_id',
            'credential_url',
            'date_obtained',
            'expiration_date',
          ],
          awards: ['name', 'awarding_body', 'date_awarded', 'description'],
          publications: [
            'title',
            'publisher_or_conference',
            'publication_date',
            'url',
            'description',
          ],
          volunteer_experience: [
            'organization_name',
            'role',
            'cause',
            'start_date',
            'end_date',
            'description',
          ],
          languages: ['language_name', 'proficiency'],
        };

        fc.assert(
          fc.property(
            // Generate array section names
            fc.constantFrom(
              'experience',
              'education',
              'projects',
              'certifications',
              'awards',
              'publications',
              'volunteer_experience',
              'languages',
            ),
            // Generate HTML with potential violations
            fc.record({
              hasDeletableItem: fc.boolean(),
              hasIndex: fc.boolean(),
              hasMultipleRoots: fc.boolean(),
            }),
            (sectionName, config) => {
              // Get a valid field name for this section
              const validFields = sectionFieldMap[sectionName];
              const fieldName = validFields[0]; // Use first field for simplicity

              // Build HTML based on configuration
              let html: string;

              if (config.hasMultipleRoots) {
                // Multiple root elements (violation)
                html = `
                  {{#each ${sectionName}}}
                    <h3 data-editable data-path="${sectionName}.${config.hasIndex ? '{{@index}}.' : ''}${fieldName}">{{${fieldName}}}</h3>
                    <p data-editable data-path="${sectionName}.${config.hasIndex ? '{{@index}}.' : ''}description">{{description}}</p>
                  {{/each}}
                `;
              } else {
                // Single root element
                const deletableAttr = config.hasDeletableItem
                  ? ' data-deletable-item'
                  : '';
                html = `
                  {{#each ${sectionName}}}
                    <div${deletableAttr}>
                      <h3 data-editable data-path="${sectionName}.${config.hasIndex ? '{{@index}}.' : ''}${fieldName}">{{${fieldName}}}</h3>
                    </div>
                  {{/each}}
                `;
              }

              const result = service.validateSection(sectionName, html);

              // Property: If there are violations, they should be identified
              if (!config.hasDeletableItem && !config.hasMultipleRoots) {
                expect(
                  result.errors.some((e: string) =>
                    e.includes('data-deletable-item'),
                  ),
                ).toBe(true);
              }

              if (!config.hasIndex) {
                expect(
                  result.errors.some((e: string) => e.includes('{{@index}}')),
                ).toBe(true);
              }

              if (config.hasMultipleRoots) {
                expect(
                  result.errors.some((e: string) =>
                    e.includes('wrapped in a single container'),
                  ),
                ).toBe(true);
              }

              // Property: If all rules are followed, validation should pass
              if (
                config.hasDeletableItem &&
                config.hasIndex &&
                !config.hasMultipleRoots
              ) {
                expect(result.isValid).toBe(true);
              }
            },
          ),
          { numRuns: 100 },
        );
      });
    });

    /**
     * Feature: template-layout-section-architecture, Property 19: Singleton section validation accuracy
     * Validates: Requirements 4.4
     *
     * Property: For any singleton section violating editability contracts,
     * the validator should identify all editability violations
     */
    describe('Property 19: Singleton section validation accuracy', () => {
      it('should identify all violations in singleton sections across random inputs', () => {
        // Map singleton sections to their valid field names
        const singletonFieldMap: Record<string, string[]> = {
          header: [
            'about_me.full_name',
            'about_me.target_job_title',
            'about_me.email',
            'about_me.phone',
            'about_me.address',
          ],
          summary: ['summary'],
          skills: ['skills.summary_text', 'skills.categorized.*.category_name'],
        };

        fc.assert(
          fc.property(
            // Generate singleton section names
            fc.constantFrom('header', 'summary', 'skills'),
            // Generate HTML with potential violations
            fc.record({
              hasLoop: fc.boolean(),
              isWrapped: fc.boolean(),
              multipleExpressions: fc.boolean(),
            }),
            (sectionName, config) => {
              // Get a valid field name for this section
              const validFields = singletonFieldMap[sectionName];
              const fieldName = validFields[0]; // Use first field for simplicity

              // Build HTML based on configuration (mutually exclusive cases)
              let html: string;

              if (config.hasLoop) {
                // Singleton with top-level loop (violation) - this takes precedence
                html = `
                  <div>
                    {{#each experience}}
                      <p>{{name}}</p>
                    {{/each}}
                  </div>
                `;
              } else if (!config.isWrapped) {
                // Expression not wrapped (violation)
                html = `
                  <div>
                    <h3>{{${fieldName}}}</h3>
                  </div>
                `;
              } else if (config.multipleExpressions) {
                // Multiple expressions in one element (violation)
                html = `
                  <div>
                    <p data-editable data-path="${fieldName}">{{${fieldName}}} - {{${fieldName}}}</p>
                  </div>
                `;
              } else {
                // Valid singleton section
                html = `
                  <div>
                    <h3 data-editable data-path="${fieldName}">{{${fieldName}}}</h3>
                  </div>
                `;
              }

              const result = service.validateSection(sectionName, html);

              // Property: If there are violations, they should be identified
              if (config.hasLoop) {
                // When there's a top-level loop, that's the primary violation
                expect(
                  result.errors.some((e: string) =>
                    e.includes('should not loop over top-level arrays'),
                  ),
                ).toBe(true);
              } else if (!config.isWrapped) {
                // When not wrapped, that's the violation
                expect(
                  result.errors.some((e: string) =>
                    e.includes('not wrapped in a data-editable element'),
                  ),
                ).toBe(true);
              } else if (config.multipleExpressions) {
                // When wrapped but has multiple expressions, Rule of One violation
                expect(
                  result.errors.some((e: string) => e.includes('Rule of One')),
                ).toBe(true);
              } else {
                // If all rules are followed, validation should pass
                expect(result.isValid).toBe(true);
              }
            },
          ),
          { numRuns: 100 },
        );
      });
    });
  });

  describe('seed template patterns', () => {
    const wrap = (inner: string) => `
      {{#each experience as |job jobIndex|}}
        <div data-deletable-item data-path="experience.{{jobIndex}}">
          ${inner}
        </div>
      {{/each}}
    `;

    it('passes a helper call with exactly one data path in an editable element', () => {
      const html = wrap(
        '<span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>',
      );
      const result = service.validateSection('experience', html);
      expect(result.errors).toEqual([]);
    });

    it('passes joinArray with one data path and string literal arguments', () => {
      const html = `
        {{#each projects as |proj projIndex|}}
          <div data-deletable-item data-path="projects.{{projIndex}}">
            <div data-editable data-path="projects.{{projIndex}}.project_name">{{joinArray proj.names "span" "tech" ", " "projects.0.technologies_used"}}</div>
          </div>
        {{/each}}
      `;
      const result = service.validateSection('projects', html);
      expect(result.errors).toEqual([]);
    });

    it('fails a helper call with two data paths in an editable element', () => {
      const html = wrap(
        '<span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date job.end_date}}</span>',
      );
      const result = service.validateSection('experience', html);
      expect(result.errors.some((e) => /Rule of One/.test(e))).toBe(true);
    });

    it('fails two plain expressions in an editable element', () => {
      const html = wrap(
        '<span data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}} {{job.company_name}}</span>',
      );
      const result = service.validateSection('experience', html);
      expect(result.errors.some((e) => /Rule of One/.test(e))).toBe(true);
    });

    it('fails a plain expression plus a helper call in one editable element', () => {
      const html = wrap(
        '<span data-editable data-path="experience.{{jobIndex}}.start_date">{{job.job_title}} {{formatDate job.start_date}}</span>',
      );
      const result = service.validateSection('experience', html);
      expect(result.errors.some((e) => /Rule of One/.test(e))).toBe(true);
    });

    it('fails an editable element holding a helper call with no data path', () => {
      const html = wrap(
        '<span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate "2020"}}</span>',
      );
      const result = service.validateSection('experience', html);
      expect(result.errors.some((e) => /contains no expressions/.test(e))).toBe(
        true,
      );
    });

    it('accepts item paths on data-deletable-item containers, including nested arrays', () => {
      const html = `
        {{#each projects as |proj projIndex|}}
          <div data-deletable-item data-path="projects.{{projIndex}}">
            <ul>
              {{#each proj.highlights as |highlight highlightIndex|}}
                <li data-deletable-item data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">
                  <span data-editable data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
                </li>
              {{/each}}
            </ul>
          </div>
        {{/each}}
      `;
      const result = service.validateSection('projects', html);
      expect(result.errors).toEqual([]);
    });

    it('still rejects an item path on a non data-deletable-item element', () => {
      const html = `
        {{#each experience as |job jobIndex|}}
          <div data-deletable-item>
            <span data-editable data-path="experience.{{jobIndex}}">{{job.job_title}}</span>
          </div>
        {{/each}}
      `;
      const result = service.validateSection('experience', html);
      expect(result.errors.some((e) => /Invalid data-path/.test(e))).toBe(true);
    });

    it('still rejects a made-up path on a data-deletable-item container', () => {
      const html = `
        {{#each experience as |job jobIndex|}}
          <div data-deletable-item data-path="bogus.{{jobIndex}}">
            <span data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</span>
          </div>
        {{/each}}
      `;
      const result = service.validateSection('experience', html);
      expect(
        result.errors.some((e) => /Invalid data-path="bogus/.test(e)),
      ).toBe(true);
    });
  });

  describe('unsafe markup', () => {
    it.each([
      ['a script', '<script>alert(1)</script>', '<script>'],
      ['an img onerror', '<img src="x" onerror="a()">', 'onerror'],
      ['a literal img url', '<img src="https://x.test/a.png">', 'img'],
    ])('rejects %s', (_name, extra, mention) => {
      const html = `
        <section>
          <p data-editable data-path="summary">{{summary}}</p>
          ${extra}
        </section>
      `;
      const result = service.validateSection('summary', html);
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.includes(mention))).toBe(true);
    });

    it('accepts an img with an expression src', () => {
      const html = `
        <section>
          <img src="{{about_me.photo}}" alt="">
          <p data-editable data-path="summary">{{summary}}</p>
        </section>
      `;
      const result = service.validateSection('summary', html);
      // Other rules may still apply, but none is about the img
      expect(result.errors.filter((e) => /img|src/i.test(e))).toEqual([]);
    });
  });
});
