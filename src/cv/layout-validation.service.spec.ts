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
    describe('what the author is free to write', () => {
      it('accepts a layout with no section placeholders', () => {
        const result = service.validateLayout(
          '<div class="cv-container"><p>hello</p></div>',
        );
        expect(result.isValid).toBe(true);
        expect(result.errors).toEqual([]);
      });

      it('accepts data expressions and data-path attributes in the layout', () => {
        const result = service.validateLayout(
          '<div class="cv-container"><h1 data-path="about_me.full_name">{{about_me.full_name}}</h1></div>',
        );
        expect(result.isValid).toBe(true);
      });

      it('accepts a render_section block in the layout', () => {
        const result = service.validateLayout(
          '<div class="cv-container">{{#render_section "about_me"}}<h1>Header</h1>{{/render_section}}</div>',
        );
        expect(result.isValid).toBe(true);
      });
    });

    describe('cv-container validation', () => {
      const layoutWith = (cls: string) =>
        `<div class="${cls}">{{#> section "summary"}}{{/section}}</div>`;

      it('should pass when an element has class cv-container', () => {
        const result = service.validateLayout(layoutWith('cv-container'));
        expect(result.isValid).toBe(true);
      });

      it('should pass when cv-container is one of several classes', () => {
        const result = service.validateLayout(layoutWith('cv cv-container'));
        expect(result.isValid).toBe(true);
      });

      it('should fail when no element has class cv-container', () => {
        const result = service.validateLayout(layoutWith('cv'));
        expect(result.isValid).toBe(false);
        expect(result.errors.join(' ')).toContain(
          'The layout needs one outer element with class "cv-container"',
        );
      });

      it('should fail when the class only starts with cv-container', () => {
        const result = service.validateLayout(layoutWith('cv-container-x'));
        expect(result.isValid).toBe(false);
        expect(result.errors.join(' ')).toContain(
          'The layout needs one outer element with class "cv-container"',
        );
      });
    });
  });

  describe('unsafe markup', () => {
    const wrap = (inner: string) =>
      `<div class="cv-container">${inner}
        {{#> section "summary"}}{{/section}}
      </div>`;

    it.each([
      ['a script', '<script>alert(1)</script>', '<script>'],
      ['an event handler', '<div onclick="x()">a</div>', 'onclick'],
      ['a javascript link', '<a href="javascript:x()">a</a>', 'javascript'],
      ['an iframe', '<iframe src="https://x.test"></iframe>', '<iframe>'],
    ])('rejects %s', (_name, inner, mention) => {
      const result = service.validateLayout(wrap(inner));
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.includes(mention))).toBe(true);
    });

    it('accepts Handlebars inside a tag', () => {
      const result = service.validateLayout(
        wrap('<div {{#if x}}class="a"{{/if}}>t</div>'),
      );
      expect(result.errors).toEqual([]);
    });
  });
});
