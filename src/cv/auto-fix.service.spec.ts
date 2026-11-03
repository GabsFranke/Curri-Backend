import { Test, TestingModule } from '@nestjs/testing';
import { AutoFixService } from './auto-fix.service';
import * as fc from 'fast-check';

describe('AutoFixService', () => {
  let service: AutoFixService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AutoFixService],
    }).compile();

    service = module.get<AutoFixService>(AutoFixService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('addDeletableItemAttribute', () => {
    it('should add data-deletable-item to loop children without the attribute', () => {
      const html = `
        {{#each experience}}
          <div class="job-entry">
            <h3>{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('data-deletable-item');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Added data-deletable-item/),
      );
    });

    it('should not add data-deletable-item if already present', () => {
      const html = `
        {{#each experience}}
          <div class="job-entry" data-deletable-item>
            <h3>{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.appliedFixes).not.toContainEqual(
        expect.stringMatching(/Added data-deletable-item/),
      );
    });

    it('should handle multiple loops independently', () => {
      const html = `
        {{#each experience}}
          <div class="job-entry">
            <h3>{{job_title}}</h3>
          </div>
        {{/each}}
        {{#each education}}
          <div class="edu-entry">
            <h3>{{degree}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('data-deletable-item');
      expect(result.appliedFixes.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('insertIndexPlaceholders', () => {
    it('should insert {{@index}} in data-paths inside loops', () => {
      const html = `
        {{#each experience}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('experience.{{@index}}.job_title');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Added {{@index}}/),
      );
    });

    it('should not insert {{@index}} if already present', () => {
      const html = `
        {{#each experience}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.{{@index}}.job_title">{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.appliedFixes).not.toContainEqual(
        expect.stringMatching(/Added {{@index}}/),
      );
    });

    it('should handle custom index variables', () => {
      const html = `
        {{#each experience as |job idx|}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('experience.{{idx}}.job_title');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Added {{idx}}/),
      );
    });

    it("keeps the loop's block params, which its body reads", () => {
      const html = `
        {{#each experience as |job jobIndex|}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.job_title">{{job.job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('{{#each experience as |job jobIndex|}}');
      expect(result.html).toContain('experience.{{jobIndex}}.job_title');
      expect(result.html).toContain('{{job.job_title}}');
    });

    it('should handle nested loops correctly', () => {
      const html = `
        {{#each experience}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.job_title">{{job_title}}</h3>
            {{#each highlights}}
              <li data-deletable-item data-editable data-path="experience.highlights">{{this}}</li>
            {{/each}}
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('experience.{{@index}}.job_title');
      expect(result.html).toContain('experience.{{@index}}.highlights');
    });
  });

  describe('fixIncorrectParentIndexSyntax', () => {
    it('should fix {{..@index}} to {{@index}}', () => {
      const html = `
        {{#each experience}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.{{..@index}}.job_title">{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('{{@index}}');
      expect(result.html).not.toContain('{{..@index}}');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed incorrect syntax.*{{..@index}}/),
      );
    });

    it('should fix {{.. @index}} with spaces', () => {
      const html = `
        {{#each education}}
          <div data-deletable-item>
            <h3 data-editable data-path="education.{{.. @index}}.degree">{{degree}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'education');

      expect(result.html).toContain('{{@index}}');
      expect(result.html).not.toContain('{{.. @index}}');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed incorrect syntax/),
      );
    });

    it('should fix {{../@index}} with forward slash', () => {
      const html = `
        {{#each experience}}
          <div data-deletable-item>
            {{#each highlights}}
              <li data-editable data-path="experience.{{../@index}}.highlights.{{@index}}">{{this}}</li>
            {{/each}}
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).toContain('{{@index}}');
      expect(result.html).not.toContain('{{../@index}}');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed incorrect syntax.*{{..\/@index}}/),
      );
    });

    it('should fix {{../ @index}} with forward slash and space', () => {
      const html = `
        {{#each projects}}
          <div data-deletable-item>
            {{#each technologies}}
              <span data-editable data-path="projects.{{../ @index}}.technologies.{{@index}}">{{this}}</span>
            {{/each}}
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'projects');

      expect(result.html).toContain('{{@index}}');
      expect(result.html).not.toContain('{{../ @index}}');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed incorrect syntax/),
      );
    });

    it('should handle multiple occurrences', () => {
      const html = `
        {{#each experience}}
          <div data-deletable-item>
            <h3 data-editable data-path="experience.{{..@index}}.job_title">{{job_title}}</h3>
            <p data-editable data-path="experience.{{..@index}}.company">{{company}}</p>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      expect(result.html).not.toContain('{{..@index}}');
      expect((result.html.match(/{{@index}}/g) || []).length).toBe(2);
      expect(
        result.appliedFixes.filter((fix) =>
          fix.includes('Fixed incorrect syntax'),
        ).length,
      ).toBe(2);
    });
  });

  describe('wrapOrphanExpressions', () => {
    it('should wrap orphan expressions in editable spans', () => {
      const html = `
        <div>
          <p>Name: {{name}}</p>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toMatch(
        /<span data-editable[^>]*data-path="name"[^>]*>{{name}}<\/span>/,
      );
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Wrapped orphan expression/),
      );
    });

    it('should not wrap expressions already in editable elements', () => {
      const html = `
        <div>
          <p data-editable data-path="summary">{{summary}}</p>
        </div>
      `;

      const result = service.autoFix(html, 'summary');

      expect(result.appliedFixes).not.toContainEqual(
        expect.stringMatching(/Wrapped orphan expression/),
      );
    });

    it('should handle multiple expressions in same text node', () => {
      const html = `
        <div>
          <p>{{first_name}} {{last_name}}</p>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toMatch(
        /<span data-editable[^>]*data-path="first_name"[^>]*>{{first_name}}<\/span>/,
      );
      expect(result.html).toMatch(
        /<span data-editable[^>]*data-path="last_name"[^>]*>{{last_name}}<\/span>/,
      );
      expect(result.appliedFixes.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('suggestPaths', () => {
    it('should suggest valid paths for invalid base path', () => {
      const suggestions = service.suggestPaths('experiance.job_title');

      expect(suggestions.length).toBeGreaterThan(0);
      expect(suggestions.some((s) => s.startsWith('experience'))).toBe(true);
    });

    it('should suggest top-level sections for completely invalid path', () => {
      const suggestions = service.suggestPaths('invalid.path');

      expect(suggestions.length).toBeGreaterThan(0);
    });

    it('should handle paths with index placeholders', () => {
      const suggestions = service.suggestPaths(
        'experience.{{@index}}.invalid_field',
      );

      expect(suggestions.length).toBeGreaterThan(0);
      expect(suggestions.some((s) => s.startsWith('experience'))).toBe(true);
    });
  });

  describe('autoFix integration', () => {
    it('should apply all fixes in sequence', () => {
      const html = `
        {{#each experience}}
          <div class="job-entry">
            <h3 data-path="experience.job_title">{{job_title}}</h3>
            <p>{{description}}</p>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      // Should have added data-deletable-item
      expect(result.html).toContain('data-deletable-item');

      // Should have inserted {{@index}}
      expect(result.html).toContain('experience.{{@index}}.job_title');

      // Should have wrapped orphan expression
      expect(result.html).toMatch(
        /<span data-editable[^>]*data-path="description"[^>]*>{{description}}<\/span>/,
      );

      // Should have tracked all fixes
      expect(result.appliedFixes.length).toBeGreaterThanOrEqual(3);
    });
  });

  // ==================== PROPERTY-BASED TESTS ====================

  describe('Property 11: Deletable item auto-fix', () => {
    /**
     * Feature: template-layout-section-architecture, Property 11: Deletable item auto-fix
     *
     * For any section HTML containing {{#each}} loops where the direct child element
     * lacks data-deletable-item, the auto-fix should add the attribute
     *
     * Validates: Requirements 3.1
     */
    it('should add data-deletable-item to all loop children missing it', () => {
      fc.assert(
        fc.property(
          fc.record({
            arrayName: fc.constantFrom(
              'experience',
              'education',
              'projects',
              'skills',
            ),
            tagName: fc.constantFrom('div', 'article', 'section', 'li'),
            className: fc.option(
              fc
                .stringMatching(/^[a-zA-Z0-9_-]+$/)
                .filter((s) => s.length > 0 && s.length < 50),
              { nil: undefined },
            ),
            innerContent: fc
              .string()
              .filter((s) => !s.includes('<') && !s.includes('>')),
          }),
          ({ arrayName, tagName, className, innerContent }) => {
            // Generate HTML with a loop that lacks data-deletable-item
            const classAttr = className ? ` class="${className}"` : '';
            const html = `
              {{#each ${arrayName}}}
                <${tagName}${classAttr}>
                  ${innerContent}
                </${tagName}>
              {{/each}}
            `;

            const result = service.autoFix(html, arrayName);

            // Property: The result should contain data-deletable-item
            expect(result.html).toContain('data-deletable-item');

            // Property: Applied fixes should mention adding the attribute
            expect(
              result.appliedFixes.some((fix) =>
                fix.includes('Added data-deletable-item'),
              ),
            ).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('Property 12: Index placeholder auto-fix', () => {
    /**
     * Feature: template-layout-section-architecture, Property 12: Index placeholder auto-fix
     *
     * For any section HTML with array paths missing {{@index}} in data-path attributes
     * inside loops, the auto-fix should insert the index placeholder
     *
     * Validates: Requirements 3.2
     */
    it('should insert {{@index}} in all data-paths inside loops', () => {
      fc.assert(
        fc.property(
          fc.record({
            arrayName: fc.constantFrom('experience', 'education', 'projects'),
            fieldName: fc.constantFrom(
              'job_title',
              'company',
              'description',
              'degree',
              'school',
            ),
            tagName: fc.constantFrom('h1', 'h2', 'h3', 'p', 'span'),
          }),
          ({ arrayName, fieldName, tagName }) => {
            // Generate HTML with data-path missing {{@index}}
            const html = `
              {{#each ${arrayName}}}
                <div data-deletable-item>
                  <${tagName} data-editable data-path="${arrayName}.${fieldName}">{{${fieldName}}}</${tagName}>
                </div>
              {{/each}}
            `;

            const result = service.autoFix(html, arrayName);

            // Property: The result should contain {{@index}} in the path
            expect(result.html).toContain(
              `${arrayName}.{{@index}}.${fieldName}`,
            );

            // Property: Applied fixes should mention adding {{@index}}
            expect(
              result.appliedFixes.some((fix) =>
                fix.includes('Added {{@index}}'),
              ),
            ).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('Property 13: Orphan expression wrapping', () => {
    /**
     * Feature: template-layout-section-architecture, Property 13: Orphan expression wrapping
     *
     * For any section HTML with unwrapped Handlebars expressions (not inside data-editable elements),
     * the auto-fix should wrap them in editable spans
     *
     * Validates: Requirements 3.3
     */
    it('should wrap all orphan expressions in editable spans', () => {
      fc.assert(
        fc.property(
          fc.record({
            fieldName: fc.constantFrom(
              'name',
              'email',
              'phone',
              'title',
              'summary',
            ),
            containerTag: fc.constantFrom('div', 'p', 'section', 'article'),
            textBefore: fc.option(
              fc.string().filter((s) => !s.includes('<') && !s.includes('>')),
              { nil: undefined },
            ),
            textAfter: fc.option(
              fc.string().filter((s) => !s.includes('<') && !s.includes('>')),
              { nil: undefined },
            ),
          }),
          ({ fieldName, containerTag, textBefore, textAfter }) => {
            // Generate HTML with orphan expression
            const before = textBefore || '';
            const after = textAfter || '';
            const html = `
              <${containerTag}>
                ${before}{{${fieldName}}}${after}
              </${containerTag}>
            `;

            const result = service.autoFix(html, 'header');

            // Property: The result should contain wrapped expression
            expect(result.html).toMatch(
              new RegExp(
                `<span data-editable[^>]*data-path="${fieldName}"[^>]*>{{${fieldName}}}<\\/span>`,
              ),
            );

            // Property: Applied fixes should mention wrapping
            expect(
              result.appliedFixes.some((fix) =>
                fix.includes('Wrapped orphan expression'),
              ),
            ).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('Property 15: Invalid path suggestions', () => {
    /**
     * Feature: template-layout-section-architecture, Property 15: Invalid path suggestions
     *
     * For any invalid data-path that cannot be auto-fixed, the validation error should
     * include suggestions for valid paths from the schema
     *
     * Validates: Requirements 3.5
     */
    it('should provide suggestions for any invalid path', () => {
      fc.assert(
        fc.property(
          fc.record({
            basePath: fc.constantFrom(
              'experience',
              'education',
              'skills',
              'invalid',
            ),
            fieldName: fc.string(),
          }),
          ({ basePath, fieldName }) => {
            const invalidPath = `${basePath}.${fieldName}`;

            const suggestions = service.suggestPaths(invalidPath);

            // Property: Should always return at least one suggestion
            expect(suggestions.length).toBeGreaterThan(0);

            // Property: Suggestions should be valid paths (from schema)
            expect(Array.isArray(suggestions)).toBe(true);
            expect(suggestions.every((s) => typeof s === 'string')).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('fixAnchorTags', () => {
    it('should add target="_blank" and rel="noopener noreferrer" to anchor tags', () => {
      const html = `
        <div>
          <a href="{{linkedin_url}}" class="link">LinkedIn</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toContain('target="_blank"');
      expect(result.html).toContain('rel="noopener noreferrer"');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed anchor tag.*target="_blank"/),
      );
    });

    it('should not modify anchor tags that already have both attributes', () => {
      const html = `
        <div>
          <a href="{{linkedin_url}}" target="_blank" rel="noopener noreferrer" class="link">LinkedIn</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.appliedFixes).not.toContainEqual(
        expect.stringMatching(/Fixed anchor tag/),
      );
    });

    it('should add rel if only target exists', () => {
      const html = `
        <div>
          <a href="{{github_url}}" target="_blank" class="link">GitHub</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toContain('rel="noopener noreferrer"');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed anchor tag/),
      );
    });

    it('should add target if only rel exists', () => {
      const html = `
        <div>
          <a href="{{website_url}}" rel="noopener noreferrer" class="link">Website</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toContain('target="_blank"');
      expect(result.appliedFixes).toContainEqual(
        expect.stringMatching(/Fixed anchor tag/),
      );
    });

    it('should handle multiple anchor tags', () => {
      const html = `
        <div>
          <a href="{{linkedin_url}}" class="link">LinkedIn</a>
          <a href="{{github_url}}" class="link">GitHub</a>
          <a href="{{website_url}}" class="link">Website</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      const targetCount = (result.html.match(/target="_blank"/g) || []).length;
      const relCount = (result.html.match(/rel="noopener noreferrer"/g) || [])
        .length;

      expect(targetCount).toBe(3);
      expect(relCount).toBe(3);
      expect(result.appliedFixes.length).toBeGreaterThanOrEqual(3);
    });

    it('should skip empty or placeholder hrefs', () => {
      const html = `
        <div>
          <a href="" class="link">Empty</a>
          <a href="#" class="link">Placeholder</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      // Should not add attributes to empty or # hrefs
      expect(result.appliedFixes).not.toContainEqual(
        expect.stringMatching(/Fixed anchor tag.*href=""/),
      );
      expect(result.appliedFixes).not.toContainEqual(
        expect.stringMatching(/Fixed anchor tag.*href="#"/),
      );
    });

    it('should handle anchor tags with Handlebars expressions', () => {
      const html = `
        {{#each about_me.links}}
          <a href="{{value}}" class="contact-link">{{value}}</a>
        {{/each}}
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toContain('target="_blank"');
      expect(result.html).toContain('rel="noopener noreferrer"');
    });

    it('should preserve existing rel values and merge with noopener noreferrer', () => {
      const html = `
        <div>
          <a href="{{url}}" rel="external" class="link">Link</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      expect(result.html).toContain('rel="external noopener noreferrer"');
      expect(result.html).toContain('target="_blank"');
    });

    it('should handle anchor tags in complex template structures', () => {
      const html = `
        {{#each projects}}
          <div data-deletable-item>
            <h3>{{project_name}}</h3>
            {{#if project_url}}
              <a href="{{project_url}}" class="project-link">View Project</a>
            {{/if}}
            {{#if repository_url}}
              <a href="{{repository_url}}" class="repo-link">Repository</a>
            {{/if}}
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'projects');

      const targetCount = (result.html.match(/target="_blank"/g) || []).length;
      const relCount = (result.html.match(/rel="noopener noreferrer"/g) || [])
        .length;

      expect(targetCount).toBe(2);
      expect(relCount).toBe(2);
    });
  });

  describe('HTML wrapper prevention', () => {
    it('should not wrap section content in <html><head></head><body> tags', () => {
      const html = `
        <h2>{{section_metadata.summary.title}}</h2>
        <p>{{summary}}</p>
      `;

      const result = service.autoFix(html, 'summary');

      // Should NOT contain HTML document structure
      expect(result.html).not.toContain('<html>');
      expect(result.html).not.toContain('<head>');
      expect(result.html).not.toContain('</html>');

      // Should contain the actual content
      expect(result.html).toContain('<h2>');
      expect(result.html).toContain('<p>');
    });

    it('should not wrap loop content in HTML tags when adding data-deletable-item', () => {
      const html = `
        {{#each experience}}
          <div class="job-entry">
            <h3>{{job_title}}</h3>
          </div>
        {{/each}}
      `;

      const result = service.autoFix(html, 'experience');

      // Should NOT contain HTML document structure
      expect(result.html).not.toContain('<html>');
      expect(result.html).not.toContain('<head>');
      expect(result.html).not.toContain('</html>');

      // Should contain the loop and content
      expect(result.html).toContain('{{#each experience}}');
      expect(result.html).toContain('data-deletable-item');
    });

    it('should not wrap orphan expressions in HTML tags', () => {
      const html = `
        <div>
          <h1>{{about_me.full_name}}</h1>
          <p>{{about_me.email}}</p>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      // Should NOT contain HTML document structure
      expect(result.html).not.toContain('<html>');
      expect(result.html).not.toContain('<head>');
      expect(result.html).not.toContain('</html>');

      // Should contain wrapped expressions
      expect(result.html).toContain('data-editable');
      expect(result.html).toContain('data-path');
    });

    it('should not wrap anchor tag fixes in HTML tags', () => {
      const html = `
        <div>
          <a href="{{linkedin_url}}" class="link">LinkedIn</a>
        </div>
      `;

      const result = service.autoFix(html, 'header');

      // Should NOT contain HTML document structure
      expect(result.html).not.toContain('<html>');
      expect(result.html).not.toContain('<head>');
      expect(result.html).not.toContain('</html>');

      // Should contain the fixed anchor
      expect(result.html).toContain('target="_blank"');
      expect(result.html).toContain('rel="noopener noreferrer"');
    });
  });
});
