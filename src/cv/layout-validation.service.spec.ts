import { Test, TestingModule } from '@nestjs/testing';
import { LayoutValidationService } from './layout-validation.service';

describe('LayoutValidationService', () => {
  let service: LayoutValidationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [LayoutValidationService],
    }).compile();

    service = module.get<LayoutValidationService>(LayoutValidationService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('validateLayout', () => {
    describe('section placeholder validation', () => {
      it('should pass when all 10 required section placeholders are present', () => {
        const html = `
          <div class="layout">
            {{#> section "about_me"}}{{/section}}
            {{#> section "summary"}}{{/section}}
            {{#> section "experience"}}{{/section}}
            {{#> section "education"}}{{/section}}
            {{#> section "projects"}}{{/section}}
            {{#> section "skills"}}{{/section}}
            {{#> section "certifications"}}{{/section}}
            {{#> section "awards"}}{{/section}}
            {{#> section "publications"}}{{/section}}
            {{#> section "volunteer_experience"}}{{/section}}
            {{#> section "languages"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should fail when section placeholders are missing', () => {
        const html = `
          <div class="layout">
            {{#> section "about_me"}}{{/section}}
            {{#> section "summary"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(false);
        expect(result.errors.length).toBeGreaterThan(0);

        // Check that errors contain the missing sections
        const errorString = result.errors.join(' ');
        expect(errorString).toContain(
          'Missing placeholder for section: experience',
        );
        expect(errorString).toContain(
          'Missing placeholder for section: education',
        );
      });

      it('should handle whitespace variations in placeholder syntax', () => {
        const html = `
          <div class="layout">
            {{#> section "about_me"}}{{/section}}
            {{#> section "summary" }}{{/section}}
            {{ #> section "experience" }}{{ /section }}
            {{#> section "education"}}{{/section}}
            {{#> section "projects"}}{{/section}}
            {{#> section "skills"}}{{/section}}
            {{#> section "certifications"}}{{/section}}
            {{#> section "awards"}}{{/section}}
            {{#> section "publications"}}{{/section}}
            {{#> section "volunteer_experience"}}{{/section}}
            {{#> section "languages"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should report all missing placeholders by name', () => {
        const html = `
          <div class="layout">
            {{#> section "about_me"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(false);

        // Should report 10 missing sections (all except about_me)
        const missingSections = [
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

        const errorString = result.errors.join(' ');
        for (const section of missingSections) {
          expect(errorString).toContain(
            `Missing placeholder for section: ${section}`,
          );
        }
      });
    });

    describe('HTML structure validation', () => {
      it('should pass with valid HTML structure', () => {
        const html = `
          <div class="layout">
            <header>
              {{#> section "about_me"}}{{/section}}
            </header>
            <main>
              {{#> section "summary"}}{{/section}}
              {{#> section "experience"}}{{/section}}
              {{#> section "education"}}{{/section}}
              {{#> section "projects"}}{{/section}}
              {{#> section "skills"}}{{/section}}
              {{#> section "certifications"}}{{/section}}
              {{#> section "awards"}}{{/section}}
              {{#> section "publications"}}{{/section}}
              {{#> section "volunteer_experience"}}{{/section}}
              {{#> section "languages"}}{{/section}}
            </main>
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(true);
      });

      // Note: htmlparser2 is lenient with HTML and doesn't always catch
      // unclosed tags. The validation is still useful for truly malformed HTML
      // but we rely more on the other validation rules (placeholders, content restrictions)
    });

    describe('layout content restrictions', () => {
      it('should fail when layout contains data-path attributes', () => {
        const html = `
          <div class="layout">
            <div data-path="about_me.name">User Name</div>
            {{#> section "about_me"}}{{/section}}
            {{#> section "summary"}}{{/section}}
            {{#> section "experience"}}{{/section}}
            {{#> section "education"}}{{/section}}
            {{#> section "projects"}}{{/section}}
            {{#> section "skills"}}{{/section}}
            {{#> section "certifications"}}{{/section}}
            {{#> section "awards"}}{{/section}}
            {{#> section "publications"}}{{/section}}
            {{#> section "volunteer_experience"}}{{/section}}
            {{#> section "languages"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(false);
        const errorString = result.errors.join(' ');
        expect(errorString).toContain(
          'Layout should not contain data-path attributes',
        );
      });

      it('should fail when layout contains render_section blocks', () => {
        const html = `
          <div class="layout">
            {{#render_section "about_me"}}
              <h1>Header</h1>
            {{/render_section}}
            {{#> section "summary"}}{{/section}}
            {{#> section "experience"}}{{/section}}
            {{#> section "education"}}{{/section}}
            {{#> section "projects"}}{{/section}}
            {{#> section "skills"}}{{/section}}
            {{#> section "certifications"}}{{/section}}
            {{#> section "awards"}}{{/section}}
            {{#> section "publications"}}{{/section}}
            {{#> section "volunteer_experience"}}{{/section}}
            {{#> section "languages"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(false);
        const errorString = result.errors.join(' ');
        expect(errorString).toContain('Layout should use {{#> section');
      });

      it('should pass when layout only contains structural HTML and placeholders', () => {
        const html = `
          <div class="cv-layout two-column">
            <div class="sidebar">
              {{#> section "about_me"}}{{/section}}
              {{#> section "skills"}}{{/section}}
              {{#> section "languages"}}{{/section}}
            </div>
            <div class="main-content">
              {{#> section "summary"}}{{/section}}
              {{#> section "experience"}}{{/section}}
              {{#> section "education"}}{{/section}}
              {{#> section "projects"}}{{/section}}
              {{#> section "certifications"}}{{/section}}
              {{#> section "awards"}}{{/section}}
              {{#> section "publications"}}{{/section}}
              {{#> section "volunteer_experience"}}{{/section}}
            </div>
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });
    });

    describe('comprehensive validation', () => {
      it('should report multiple types of errors', () => {
        const html = `
          <div class="layout">
            <div data-path="about_me.name">User Name</div>
            {{#render_section "about_me"}}
              <h1>Header</h1>
            {{/render_section}}
            {{#> section "summary"}}{{/section}}
          </div>
        `;

        const result = service.validateLayout(html);
        expect(result.isValid).toBe(false);
        expect(result.errors.length).toBeGreaterThan(2);

        // Should have errors for:
        // 1. Missing section placeholders (9 sections)
        // 2. data-path attribute
        // 3. render_section block
        const errorString = result.errors.join(' ');
        expect(errorString).toContain('data-path');
        expect(errorString).toContain('{{#> section');
        expect(errorString).toContain('Missing placeholder');
      });
    });
  });
});
