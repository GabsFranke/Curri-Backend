import {
  StyleGenerationService,
  type StyleVariables,
} from './style-generation.service';

describe('StyleGenerationService page breaks', () => {
  const service = new StyleGenerationService();
  const withPage = (page: Record<string, unknown>) =>
    ({
      typography: {},
      colors: {},
      layout: { page },
    }) as unknown as StyleVariables;

  /** The break-inside rule of the item classes and of the section classes. */
  const rules = (page: Record<string, unknown>) => {
    const css = service.generatePdfCSS(withPage(page), '');
    const rule = (selector: string) => {
      const block = css
        .split('}')
        .find((chunk) => chunk.split('{')[0].includes(selector));
      return /\sbreak-inside: (\w+)/.exec(block ?? '')?.[1];
    };
    return { section: rule('.cv-section'), item: rule('.experience-item') };
  };

  it.each([
    ['the boolean false', false, 'avoid'],
    ['the text "false"', 'false', 'avoid'],
    ['the boolean true', true, 'auto'],
    ['the text "true"', 'true', 'auto'],
  ])('reads %s for allow_item_breaks as it says', (_name, stored, expected) => {
    expect(rules({ allow_item_breaks: stored }).item).toBe(expected);
  });

  it.each([
    ['the boolean false', false, 'avoid'],
    ['the text "false"', 'false', 'avoid'],
    ['the boolean true', true, 'auto'],
    ['the text "true"', 'true', 'auto'],
  ])(
    'reads %s for allow_section_breaks as it says',
    (_name, stored, expected) => {
      expect(rules({ allow_section_breaks: stored }).section).toBe(expected);
    },
  );

  it('reads the camelCase spelling the same way', () => {
    expect(
      rules({ allowItemBreaks: 'false', allowSectionBreaks: 'false' }),
    ).toEqual({ section: 'avoid', item: 'avoid' });
  });

  it('keeps items together and sections splittable when nothing is set', () => {
    expect(rules({})).toEqual({ section: 'auto', item: 'avoid' });
  });
});
