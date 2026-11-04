import { Test, TestingModule } from '@nestjs/testing';
import { CssValidationService } from './css-validation.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import * as fc from 'fast-check';

describe('CssValidationService', () => {
  let service: CssValidationService;
  let styleGenerationService: StyleGenerationService;

  const mockStyleVariables: StyleVariables = {
    colors: {
      primary: '#3b82f6',
      secondary: '#64748b',
      text: '#1e293b',
      background: '#ffffff',
    },
    typography: {
      font_family_body: 'Inter',
      font_size_base: '16px',
      line_height_base: '1.5',
    },
    layout: {
      gap: '1rem',
      section_gap: '2rem',
      page_margin: '2rem',
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [CssValidationService, StyleGenerationService],
    }).compile();

    service = module.get<CssValidationService>(CssValidationService);
    styleGenerationService = module.get<StyleGenerationService>(
      StyleGenerationService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('validateCss', () => {
    it('should pass validation for CSS using only variables', () => {
      const css = `
        .header {
          color: var(--colors-primary);
          font-size: var(--typography-font-size-base);
          margin: var(--layout-gap);
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should fail validation for hardcoded hex color', () => {
      const css = `
        .header {
          color: #ff0000;
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].code).toBe('HARDCODED_COLOR');
      expect(result.errors[0].message).toContain('#ff0000');
    });

    it('should fail validation for hardcoded rgb color', () => {
      const css = `
        .header {
          background: rgb(255, 0, 0);
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].code).toBe('HARDCODED_COLOR');
    });

    it('should fail validation for hardcoded size values', () => {
      const css = `
        .header {
          padding: 20px;
          margin: 1.5rem;
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors.some((e) => e.code === 'HARDCODED_SIZE')).toBe(true);
    });

    it('should allow hardcoded values in var() fallbacks', () => {
      const css = `
        .header {
          color: var(--colors-primary, #3b82f6);
          padding: var(--layout-gap, 1rem);
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should fail validation for undefined CSS variables', () => {
      const css = `
        .header {
          color: var(--colors-undefined);
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].code).toBe('UNDEFINED_VARIABLE');
      expect(result.errors[0].message).toContain('--colors-undefined');
    });

    it('should provide suggestions for undefined variables', () => {
      const css = `
        .header {
          color: var(--colors-primry);
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors[0].suggestions).toBeDefined();
      expect(result.errors[0].suggestions!.length).toBeGreaterThan(0);
    });

    it('should warn about unused variables', () => {
      const css = `
        .header {
          color: var(--colors-primary);
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.warnings).toBeDefined();
      expect(result.warnings!.length).toBeGreaterThan(0);
      expect(result.warnings!.some((w) => w.includes('never used'))).toBe(true);
    });

    it('should handle invalid CSS syntax', () => {
      const css = `
        .header {
          color: #ff0000
        }
        .footer {
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].code).toBe('INVALID_CSS_SYNTAX');
    });

    it('should handle empty CSS', () => {
      const css = '';

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(true);
    });

    it('should validate multiple errors in same CSS', () => {
      const css = `
        .header {
          color: #ff0000;
          background: var(--colors-undefined);
          padding: 20px;
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      expect(result.isValid).toBe(false);
      expect(result.errors.length).toBeGreaterThanOrEqual(3);
      expect(result.errors.some((e) => e.code === 'HARDCODED_COLOR')).toBe(
        true,
      );
      expect(result.errors.some((e) => e.code === 'UNDEFINED_VARIABLE')).toBe(
        true,
      );
      expect(result.errors.some((e) => e.code === 'HARDCODED_SIZE')).toBe(true);
    });

    it('should not flag hardcoded values for non-size properties', () => {
      const css = `
        .header {
          z-index: 100;
          opacity: 0.5;
        }
      `;

      const result = service.validateCss(css, mockStyleVariables);

      // Should not have HARDCODED_SIZE errors for these properties
      expect(
        result.errors.filter((e) => e.code === 'HARDCODED_SIZE'),
      ).toHaveLength(0);
    });
  });

  describe('Property 21: CSS variable enforcement', () => {
    /**
     * Feature: template-layout-section-architecture, Property 21: CSS variable enforcement
     * For any CSS string containing hardcoded themeable values (colors, sizes) not wrapped in var(),
     * validation should reject it
     * Validates: Requirements 5.1
     */
    it('should reject CSS with hardcoded themeable values', () => {
      fc.assert(
        fc.property(
          fc.oneof(
            // Generate CSS with hardcoded rgb colors
            fc
              .tuple(
                fc.integer({ min: 0, max: 255 }),
                fc.integer({ min: 0, max: 255 }),
                fc.integer({ min: 0, max: 255 }),
              )
              .map(([r, g, b]) => `.test { color: rgb(${r}, ${g}, ${b}); }`),
            // Generate CSS with hardcoded sizes
            fc
              .integer({ min: 1, max: 100 })
              .map((size) => `.test { padding: ${size}px; }`),
            fc
              .float({
                min: Math.fround(0.1),
                max: Math.fround(10),
                noNaN: true,
              })
              .map((size) => `.test { margin: ${size}rem; }`),
          ),
          (css) => {
            const result = service.validateCss(css, mockStyleVariables);

            // Should reject hardcoded values
            expect(result.isValid).toBe(false);
            expect(result.errors.length).toBeGreaterThan(0);
            expect(
              result.errors.some(
                (e) =>
                  e.code === 'HARDCODED_COLOR' || e.code === 'HARDCODED_SIZE',
              ),
            ).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('Property 23: Style variable usage validation', () => {
    /**
     * Feature: template-layout-section-architecture, Property 23: Style variable usage validation
     * For any set of style variables, validation should fail if any defined variable is not used
     * in either global_css or any section_css
     * Validates: Requirements 5.3
     */
    it('should warn about unused variables', () => {
      fc.assert(
        fc.property(
          fc.record({
            // Generate a subset of variables to use
            usedVars: fc.subarray(
              [
                'colors-primary',
                'colors-secondary',
                'typography-font-size-base',
                'layout-gap',
              ],
              { minLength: 0, maxLength: 3 },
            ),
          }),
          ({ usedVars }) => {
            // Create CSS using only the selected variables
            const css = usedVars
              .map((v) => `.test { property: var(--${v}); }`)
              .join('\n');

            const result = service.validateCss(css, mockStyleVariables);

            // Should have warnings for unused variables
            if (usedVars.length < 4) {
              expect(result.warnings).toBeDefined();
              expect(result.warnings!.length).toBeGreaterThan(0);
            }

            // All used variables should not appear in warnings
            usedVars.forEach((varName) => {
              if (result.warnings) {
                expect(result.warnings.every((w) => !w.includes(varName))).toBe(
                  true,
                );
              }
            });
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should fail validation for undefined variable references', () => {
      fc.assert(
        fc.property(
          fc
            .string({ minLength: 5, maxLength: 20 })
            .filter((s) => /^[a-zA-Z][a-zA-Z0-9-]*$/.test(s)), // Valid CSS variable name
          (randomVarName) => {
            const css = `.test { color: var(--undefined-${randomVarName}); }`;

            const result = service.validateCss(css, mockStyleVariables);

            // Should fail validation for undefined variable
            expect(result.isValid).toBe(false);
            expect(
              result.errors.some((e) => e.code === 'UNDEFINED_VARIABLE'),
            ).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('unsafe CSS', () => {
    it.each([
      ['@import', '@import url("https://x.test/a.css");'],
      ['a remote url', '.a { background: url(https://x.test/a.png); }'],
      ['an escaped url', '.a { background: \\75rl(https://x.test/a.png); }'],
      [
        'a style breakout',
        '.a { color: var(--colors-primary); } /* </style> */',
      ],
    ])('reports %s with code UNSAFE_CSS', (_name, css) => {
      const result = service.validateCss(css, mockStyleVariables);
      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'UNSAFE_CSS')).toBe(true);
    });

    it('reports the syntax error too when the CSS does not parse', () => {
      const result = service.validateCss(
        '.a { background: url(https://x.test/a.png); } }',
        mockStyleVariables,
      );
      const codes = result.errors.map((e) => e.code);
      expect(codes).toContain('UNSAFE_CSS');
      expect(codes).toContain('INVALID_CSS_SYNTAX');
    });

    it('accepts an inline image and a bullet escape', () => {
      const result = service.validateCss(
        '.a { background: url(data:image/png;base64,AA); } .b::before { content: "\\2022"; }',
        mockStyleVariables,
      );
      expect(result.errors.filter((e) => e.code === 'UNSAFE_CSS')).toEqual([]);
    });
  });
});
