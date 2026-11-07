import { injectScenes } from './scene-inject.util';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const IMG = (url: string) =>
  `<img class="cv-scene" alt="" src="${url}" style="display:block;width:100%;height:100%;object-fit:contain">`;

describe('injectScenes', () => {
  it('puts the picture right after the opening tag of a spot', () => {
    const html = '<div class="a"><section data-scene="hero"></section></div>';

    expect(injectScenes(html, { hero: PNG })).toBe(
      `<div class="a"><section data-scene="hero">${IMG(PNG)}</section></div>`,
    );
  });

  it('fills two spots', () => {
    const html = '<div data-scene="one"></div><p data-scene="two">text</p>';

    expect(injectScenes(html, { one: PNG, two: `${PNG}BBBB` })).toBe(
      `<div data-scene="one">${IMG(PNG)}</div><p data-scene="two">${IMG(`${PNG}BBBB`)}text</p>`,
    );
  });

  it('leaves a spot without a picture alone', () => {
    const html = '<div data-scene="other"></div>';

    expect(injectScenes(html, { hero: PNG })).toBe(html);
  });

  it('ignores a value that is not a PNG data URL', () => {
    const html = '<div data-scene="hero"></div>';

    expect(injectScenes(html, { hero: 'https://evil.test/x.png' })).toBe(html);
    expect(injectScenes(html, { hero: 'data:image/svg+xml;base64,AAAA' })).toBe(
      html,
    );
  });

  it('finds data-scene among other attributes', () => {
    const html = '<div id="x" class="y" data-scene="hero" style="top:0"></div>';

    expect(injectScenes(html, { hero: PNG })).toBe(
      `<div id="x" class="y" data-scene="hero" style="top:0">${IMG(PNG)}</div>`,
    );
  });

  it('leaves html without spots unchanged', () => {
    const html = '<div>{{name}}</div><span class="data-scene"></span>';

    expect(injectScenes(html, { hero: PNG })).toBe(html);
  });

  it('does not take a name from the object prototype', () => {
    const html = '<div data-scene="constructor"></div>';

    expect(injectScenes(html, {})).toBe(html);
  });
});
