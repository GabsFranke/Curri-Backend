import {
  StyleGenerationService,
  type StyleVariables,
} from './style-generation.service';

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
});
