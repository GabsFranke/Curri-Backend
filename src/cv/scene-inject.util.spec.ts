import { injectScenes } from './scene-inject.util';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const PNG2 = 'data:image/png;base64,iVBORw0KGgoBBBB';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const IMG = (url: string) =>
  `<img class="cv-scene" alt="" src="${url}" style="display:block;width:100%;height:100%;object-fit:contain">`;
const img = (url: string) => ({
  url,
  as: 'img' as const,
  width: 64,
  height: 64,
});
const background = (url: string) => ({
  url,
  as: 'background' as const,
  width: 64,
  height: 64,
});

describe('injectScenes', () => {
  it('puts the picture right after the opening tag of a spot', () => {
    const html = '<div class="a"><section data-scene="hero"></section></div>';

    expect(injectScenes(html, { hero: img(PNG) })).toBe(
      `<div class="a"><section data-scene="hero">${IMG(PNG)}</section></div>`,
    );
  });

  it('puts a JPEG in as an img too', () => {
    const html = '<div data-scene="hero"></div>';

    expect(injectScenes(html, { hero: img(JPEG) })).toBe(
      `<div data-scene="hero">${IMG(JPEG)}</div>`,
    );
  });

  it('fills two spots', () => {
    const html = '<div data-scene="one"></div><p data-scene="two">text</p>';

    expect(injectScenes(html, { one: img(PNG), two: img(PNG2) })).toBe(
      `<div data-scene="one">${IMG(PNG)}</div><p data-scene="two">${IMG(PNG2)}text</p>`,
    );
  });

  it('puts a background spot in the style of the opening tag, with no img', () => {
    const html = '<div class="a" data-scene="bg">text</div>';

    expect(injectScenes(html, { bg: background(JPEG) })).toBe(
      `<div class="a" data-scene="bg" style="--scene:url(${JPEG})">text</div>`,
    );
  });

  it('puts a background style before the slash of a self-closing tag', () => {
    const html = '<hr data-scene="bg" />';

    expect(injectScenes(html, { bg: background(PNG) })).toBe(
      `<hr data-scene="bg" style="--scene:url(${PNG})" />`,
    );
  });

  it('leaves a background spot that already has a style alone', () => {
    const html = '<div style="top:0" data-scene="bg"></div>';
    const after = '<div data-scene="bg" style="top:0"></div>';

    expect(injectScenes(html, { bg: background(PNG) })).toBe(html);
    expect(injectScenes(after, { bg: background(PNG) })).toBe(after);
  });

  it('fills an img spot and a background spot in the same html', () => {
    const html =
      '<header data-scene="bg"><div data-scene="hero"></div></header>';

    expect(injectScenes(html, { bg: background(JPEG), hero: img(PNG) })).toBe(
      `<header data-scene="bg" style="--scene:url(${JPEG})"><div data-scene="hero">${IMG(PNG)}</div></header>`,
    );
  });

  it('leaves a spot without a picture alone', () => {
    const html = '<div data-scene="other"></div>';

    expect(injectScenes(html, { hero: img(PNG) })).toBe(html);
  });

  it('ignores a value that is not a PNG or JPEG data URL', () => {
    const html = '<div data-scene="hero"></div>';

    expect(injectScenes(html, { hero: img('https://evil.test/x.png') })).toBe(
      html,
    );
    expect(
      injectScenes(html, { hero: img('data:image/svg+xml;base64,AAAA') }),
    ).toBe(html);
    expect(
      injectScenes(html, { hero: background('https://evil.test/x.png') }),
    ).toBe(html);
  });

  it('ignores a data URL that carries anything past the base64', () => {
    const html = '<div data-scene="hero"></div>';
    const quote = 'data:image/png;base64,AAAA" onerror="alert(1)';

    expect(injectScenes(html, { hero: img(quote) })).toBe(html);
    expect(injectScenes(html, { hero: img(`${PNG}"><b>`) })).toBe(html);
    expect(injectScenes(html, { hero: img('data:image/png;base64,') })).toBe(
      html,
    );
    expect(injectScenes(html, { hero: background(`${PNG})x`) })).toBe(html);
  });

  it('finds data-scene among other attributes', () => {
    const html = '<div id="x" class="y" data-scene="hero" title="t"></div>';

    expect(injectScenes(html, { hero: img(PNG) })).toBe(
      `<div id="x" class="y" data-scene="hero" title="t">${IMG(PNG)}</div>`,
    );
  });

  it('leaves html without spots unchanged', () => {
    const html = '<div>{{name}}</div><span class="data-scene"></span>';

    expect(injectScenes(html, { hero: img(PNG) })).toBe(html);
  });

  it('does not take a name from the object prototype', () => {
    const html = '<div data-scene="constructor"></div>';

    expect(injectScenes(html, {})).toBe(html);
  });
});
