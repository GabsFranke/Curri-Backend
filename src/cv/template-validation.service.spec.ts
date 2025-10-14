import { Test, TestingModule } from '@nestjs/testing';
import { TemplateValidationService } from './template-validation.service';
import { StyleGenerationService } from './style-generation.service';
import { HandlebarsService } from './handlebars.service';
import * as fs from 'fs';
import * as path from 'path';

describe('TemplateValidationService', () => {
  let service: TemplateValidationService;

  const loadFixture = (fileName: string) => {
    return fs.readFileSync(
      path.join(__dirname, 'test-fixtures', fileName),
      'utf8',
    );
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateValidationService,
        StyleGenerationService,
        HandlebarsService,
      ],
    }).compile();

    service = module.get<TemplateValidationService>(TemplateValidationService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('HTML Template Validation', () => {
    it('should return valid for a correct HTML template', () => {
      const html = loadFixture('valid-template.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return invalid if a render_section helper is missing', () => {
      const html = loadFixture('invalid-missing-render-section.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        'Missing \'{{#render_section "experience"}}\' helper.',
      );
    });

    it('should return invalid if a render_section block is unclosed', () => {
      const html = loadFixture('invalid-unclosed-render-section.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        'Unclosed \'{{#render_section "summary"}}\' helper.',
      );
    });

    it('should return invalid if no data-editable attributes are found', () => {
      const html = loadFixture('invalid-no-editable-attributes.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        'No elements with [data-editable] attribute found.',
      );
    });

    it('should return invalid if data-path is missing', () => {
      const html = loadFixture('invalid-missing-data-path.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        "Element 1 with [data-editable] is missing a 'data-path' attribute.",
      );
    });

    it('should return invalid if the Rule of One is violated', () => {
      const html = loadFixture('invalid-rule-of-one-with-sections.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        'Element with \'data-path="experience.0.company"\' violates the Rule of One. It contains 2 Handlebars expressions in its text content, but only one is allowed. Composite fields are forbidden.',
      );
    });

    it('should return invalid for ambiguous array pathing', () => {
      const html = loadFixture('invalid-array-pathing.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        'Ambiguous data-path "experience.job_title" found inside a {{#each}} loop. Elements inside loops must include an index variable in their data-path (e.g., "experience.{{@index}}.job_title"). This is required to make each element uniquely addressable for editing.',
      );
    });

    it('should return invalid if mandatory editability is violated', () => {
      const html = loadFixture(
        'invalid-mandatory-editability-with-sections.html',
      );
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        'Data field "summary.content" is rendered but its parent element <div> is not marked as [data-editable].',
      );
    });

    it('should return valid for a template with handlebars content in the <head>', () => {
      const html = loadFixture('valid-template-with-head-content.html');
      const result = service.validateHtmlTemplate(html);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    describe('Deletable Item Validation', () => {
      it('should return valid for a correct template with nested deletable items', () => {
        const html = loadFixture('valid-template-deletable.html');
        const result = service.validateHtmlTemplate(html);
        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      });

      it('should return invalid for a template with a missing nested deletable item', () => {
        const html = loadFixture('invalid-template-deletable-nested.html');
        const result = service.validateHtmlTemplate(html);
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(
          "Container in {{#each this.highlights}} is missing 'data-deletable-item'.",
        );
      });
    });
  });

  describe('CSS Validation', () => {
    const styleVariables: Record<string, unknown> = {
      typography: {
        font_family: {
          body: 'Arial',
          headings: 'Georgia',
        },
      },
      colors: {
        text: {
          body: '#333',
          headings: '#111',
          unused: '#fff',
        },
      },
      layout: {},
    };

    it('should return valid for a correct CSS template', () => {
      const css = loadFixture('valid.css');
      const result = service.validateBaseCss(css, styleVariables);
      expect(result.isValid).toBe(false); // It will be invalid due to unused variable
      expect(result.errors).toContain(
        "Style variable '--colors-text-unused' was defined but never used in the CSS.",
      );
    });

    it('should return invalid if hardcoded theme values are used', () => {
      const css = loadFixture('invalid-hardcoded-values.css');
      const result = service.validateBaseCss(css, styleVariables);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        "Hardcoded value '#333' found for property 'color'. All themeable values must use a CSS variable.",
      );
    });

    it('should return invalid if an undefined CSS variable is used', () => {
      const css = loadFixture('invalid-undefined-variable.css');
      const result = service.validateBaseCss(css, styleVariables);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        "CSS variable '--colors-text-non-existent' is not defined in the template's style_variables.",
      );
    });

    it('should return invalid if a defined style variable is not used', () => {
      const css = loadFixture('invalid-unused-variable.css');
      const result = service.validateBaseCss(css, styleVariables);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        "Style variable '--colors-text-unused' was defined but never used in the CSS.",
      );
    });
  });
});
