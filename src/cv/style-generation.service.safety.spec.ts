import {
  StyleGenerationService,
  type StyleVariables,
} from './style-generation.service';
import { findUnsafeStyleValues } from './template-safety';

describe('StyleGenerationService safety', () => {
  const service = new StyleGenerationService();
  const base = (colors: Record<string, string>): StyleVariables => ({
    typography: { font_family: "'Inter', sans-serif" },
    colors,
    layout: { page: { margin_top: '15mm' } },
  });

  it('accepts real style variables', () => {
    expect(service.isValidStyleVariables(base({ text: '#333333' }))).toBe(true);
  });

  it.each([
    ['a style breakout', { text: '</style><script>1</script>' }],
    ['a remote url', { text: 'url(https://x.test/a.png)' }],
    ['a key with a brace', { 'x}': '#fff' }],
  ])('refuses %s', (_name, colors) => {
    expect(service.isValidStyleVariables(base(colors))).toBe(false);
  });

  it('skips unsafe values when generating CSS and warns', () => {
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const css = service.generateCssFromVariables(
      base({ text: '#333333', bad: 'red; background: url(https://x.test)' }),
    );
    expect(css).toContain('--colors-text: #333333;');
    expect(css).not.toContain('bad');
    expect(css).not.toContain('url(');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('keeps </style out of the PDF and preview CSS', () => {
    const vars = base({ text: '#333333' });
    const baseCss = 'a { color: red; } /* </STYLE><script>1</script> */';

    for (const css of [
      service.generatePdfCSS(vars, baseCss),
      service.generateCompleteCSS(vars, baseCss),
    ]) {
      expect(css).not.toMatch(/<\/style/i);
      expect(css).toContain('color: red');
    }
  });
  describe('prototype pollution', () => {
    const polluted = () => ({}) as Record<string, unknown>;
    let warn: jest.SpyInstance;

    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => {
      warn.mockRestore();
      delete (Object.prototype as Record<string, unknown>).polluted;
    });

    it('refuses a dotted __proto__ key and leaves Object.prototype alone', () => {
      const vars = base({ '__proto__.polluted': 'yes' });
      expect(service.isValidStyleVariables(vars)).toBe(false);
      expect(findUnsafeStyleValues(vars).length).toBeGreaterThan(0);
      expect(polluted().polluted).toBeUndefined();
    });

    it('does not pollute when normalizeStyleVariables is called directly', () => {
      const result = service.normalizeStyleVariables(
        base({ '__proto__.polluted': 'yes', text: '#111111' }),
      );
      expect(polluted().polluted).toBeUndefined();
      expect(result.colors.text).toBe('#111111');
      expect(Object.keys(result.colors)).toEqual(['text']);
      expect(warn).toHaveBeenCalled();
    });

    it.each([
      'constructor.prototype.polluted',
      'a.__proto__.polluted',
      'prototype.polluted',
      'constructor',
    ])('skips the key %s in normalizeStyleVariables', (key) => {
      const result = service.normalizeStyleVariables(
        base({ [key]: 'yes', text: '#111111' }),
      );
      expect(polluted().polluted).toBeUndefined();
      expect(Object.keys(result.colors)).toEqual(['text']);
    });

    it('skips an own __proto__ key from JSON, also when nested', () => {
      const vars = JSON.parse(
        '{"typography":{},"colors":{"__proto__":{"polluted":"yes"},"group":{"__proto__":{"polluted":"yes"},"ok":"#222222"}},"layout":{}}',
      ) as StyleVariables;
      const result = service.normalizeStyleVariables(vars);
      expect(polluted().polluted).toBeUndefined();
      expect(Object.getPrototypeOf(result.colors)).toBe(Object.prototype);
      expect(result.colors).toEqual({ group: { ok: '#222222' } });
    });

    it('does not pollute or emit anything when generateCssFromVariables is called directly', () => {
      const css = service.generateCssFromVariables(
        base({ '__proto__.polluted': 'yes', text: '#111111' }),
      );
      expect(polluted().polluted).toBeUndefined();
      expect(css).toContain('--colors-text: #111111;');
      expect(css).not.toContain('proto');
      expect(css).not.toContain('yes');
    });

    it('does not walk into an inherited name when nesting dotted keys', () => {
      // "toString" is on every object but is not an own property
      const result = service.normalizeStyleVariables(
        base({ 'toString.x': '1', 'valueOf.y': '2' }),
      );
      expect(result.colors).toEqual({
        toString: { x: '1' },
        valueOf: { y: '2' },
      });
      expect(typeof polluted().toString).toBe('function');
    });

    it('keeps normal dotted keys working', () => {
      const result = service.normalizeStyleVariables(
        base({ 'text.primary': '#111', 'text.muted': '#999', accent: '#f00' }),
      );
      expect(result.colors).toEqual({
        text: { primary: '#111', muted: '#999' },
        accent: '#f00',
      });
    });

    it('does not set a dotted value below a primitive', () => {
      const result = service.normalizeStyleVariables(
        base({ text: '#111', 'text.muted': '#999' }),
      );
      expect(result.colors).toEqual({ text: '#111' });
    });
  });
});
