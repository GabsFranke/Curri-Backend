import * as Handlebars from 'handlebars';
import {
  ALLOWED_HELPERS,
  findUnsafeCss,
  findUnsafeHandlebars,
  findUnsafeMarkup,
  findUnsafeStyleValues,
  sanitizeRenderedHtml,
} from './template-safety';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { HandlebarsService } from './handlebars.service';
import { injectScenes } from './scene-inject.util';
import { UpdateCvCustomizationDto } from './dto/cv.dto';

describe('findUnsafeMarkup', () => {
  describe.each([
    ['script element', '<div><script>alert(1)</script></div>'],
    ['img onerror', '<img src=x onerror=alert(1)>'],
    ['svg onload', '<svg onload="alert(1)"><g></g></svg>'],
    ['mixed case handler', '<div ONCLICK="alert(1)">x</div>'],
    ['javascript href', '<a href="javascript:alert(1)">x</a>'],
    ['entity encoded href', '<a href="&#106;avascript:alert(1)">x</a>'],
    ['hex entity href', '<a href="&#x6A;avascript:alert(1)">x</a>'],
    ['whitespace in scheme', '<a href=" java\nscript:alert(1)">x</a>'],
    ['tab entity in scheme', '<a href="java&Tab;script:alert(1)">x</a>'],
    ['vbscript href', '<a href="vbscript:msgbox(1)">x</a>'],
    ['data href', '<a href="data:text/html,<b>x</b>">x</a>'],
    ['data src on iframe', '<iframe src="data:text/html,x"></iframe>'],
    ['iframe', '<iframe src="https://x.test"></iframe>'],
    ['base', '<base href="https://x.test/">'],
    ['link', '<link rel="stylesheet" href="https://x.test/a.css">'],
    ['form', '<form action="https://x.test"><input name="a"></form>'],
    [
      'meta http-equiv',
      '<meta http-equiv="refresh" content="0;url=https://x">',
    ],
    ['use', '<svg><use href="#a"></use></svg>'],
    ['style element', '<style>a{color:red}</style>'],
    [
      'unsafe style attribute',
      '<div style="background:url(https://x.test)">x</div>',
    ],
    [
      'escaped url in style',
      '<div style="background:\\75rl(https://x.test)">x</div>',
    ],
    [
      'expression() in style',
      '<div style="width:expression(alert(1))">x</div>',
    ],
    [
      'srcset',
      '<img srcset="https://x.test/a.png 1x" src="{{about_me.photo}}">',
    ],
    ['literal img url', '<img src="https://x.test/a.png">'],
    ['relative img url', '<img src="/api/secret">'],
    ['data svg on a', '<a href="data:image/svg+xml,<svg/>">x</a>'],
  ])('refuses %s', (_name, html) => {
    it('returns at least one message', () => {
      expect(findUnsafeMarkup(html).length).toBeGreaterThan(0);
    });
  });

  describe('keeps legitimate markup', () => {
    it.each([
      ['#if inside a tag', '<div {{#if x}}class="a"{{/if}}>t</div>'],
      [
        '#if else inside a tag',
        '<div {{#if x}}class="a"{{else}}class="b"{{/if}}>t</div>',
      ],
      ['href expression', '<a href="{{url}}">{{label}}</a>'],
      ['mailto expression', '<a href="mailto:{{email}}">{{email}}</a>'],
      ['img expression', '<img src="{{about_me.photo}}" alt="">'],
      ['img data url', '<img src="data:image/png;base64,AA" alt="">'],
      [
        'wrappers',
        '<html><head><title>t</title><meta charset="utf-8"></head><body><p>x</p></body></html>',
      ],
      ['comment with markup', '{{!-- <script>alert(1)</script> --}}<p>x</p>'],
      [
        'partial and each',
        '{{#each links}}<li data-path="a.{{@index}}">{{value}}</li>{{/each}}',
      ],
      [
        'svg gradient',
        '<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient></defs><rect fill="url(#g)" width="10" height="10"/></svg>',
      ],
      ['text that looks hostile', '<p>use javascript: or onclick= in text</p>'],
    ])('%s', (_name, html) => {
      expect(findUnsafeMarkup(html)).toEqual([]);
    });
  });

  it('names the problem in each message', () => {
    expect(findUnsafeMarkup('<script></script>')[0]).toContain('<script>');
    expect(findUnsafeMarkup('<div onclick="x"></div>')[0]).toContain('onclick');
    expect(
      findUnsafeMarkup('<div style="background:url(https://x)"></div>')[0],
    ).toContain('CSS');
  });

  it('catches a handler hidden behind a Handlebars block', () => {
    expect(
      findUnsafeMarkup('<div {{#if x}}onclick="alert(1)"{{/if}}>t</div>')
        .length,
    ).toBeGreaterThan(0);
  });
});

describe('findUnsafeCss', () => {
  describe.each([
    ['@import', '@import url("https://x.test/a.css");'],
    ['@import string', '@import "https://x.test/a.css";'],
    ['escaped @import', '@\\69mport "https://x.test/a.css";'],
    ['remote url', 'a { background: url(https://x.test/a.png); }'],
    ['quoted remote url', 'a { background: url("https://x.test/a.png"); }'],
    ['escaped url', 'a { background: \\75rl(https://x.test/a.png); }'],
    [
      'escaped url with space',
      'a { background: \\75 rl(https://x.test/a.png); }',
    ],
    ['relative url', 'a { background: url(/api/secret); }'],
    ['data non-image url', 'a { background: url(data:text/html,x); }'],
    [
      '</style in a comment',
      'a { color: red; } /* </style><script>1</script> */',
    ],
    [
      '</style in a string',
      'a::after { content: "</style><script>1</script>"; }',
    ],
    ['uppercase </STYLE', 'a { color: red; } /* </STYLE> */'],
    ['image-set', 'a { background: image-set("a.png" 1x); }'],
    ['src()', 'a { background: src("a.png"); }'],
    ['expression()', 'a { width: expression(alert(1)); }'],
    ['behavior', 'a { behavior: none; }'],
    ['-moz-binding', 'a { -moz-binding: none; }'],
    ['url in at-rule params', '@namespace url(https://x.test/ns);'],
    [
      'font-face remote src',
      '@font-face { font-family: X; src: url(https://x.test/f.woff2); }',
    ],
    ['unparseable with url', 'a { background: url(https://x.test/a.png) '],
  ])('refuses %s', (_name, css) => {
    it('returns at least one message', () => {
      expect(findUnsafeCss(css).length).toBeGreaterThan(0);
    });
  });

  describe('keeps legitimate CSS', () => {
    it.each([
      ['escaped bullet', 'li::before { content: "\\2022"; }'],
      ['data image url', 'a { background: url(data:image/png;base64,AA); }'],
      [
        'quoted data image url',
        'a { background: url("data:image/svg+xml,%3Csvg/%3E"); }',
      ],
      ['id url', 'a { fill: url(#g); }'],
      ['gradient', 'a { background: linear-gradient(90deg, #000, #fff); }'],
      ['font stack', "a { font-family: 'Inter', sans-serif; }"],
      ['variables', 'a { color: var(--colors-primary, #333); }'],
      ['media query', '@media print { a { color: black; } }'],
      ['page rule', '@page { size: A4; margin: 0; }'],
      ['empty', ''],
    ])('%s', (_name, css) => {
      expect(findUnsafeCss(css)).toEqual([]);
    });
  });
});

describe('findUnsafeStyleValues', () => {
  it.each([
    ['a style break out', { colors: { x: '</style><script>1</script>' } }],
    ['a remote url', { colors: { x: 'url(https://x.test/a.png)' } }],
    ['a key with a brace', { colors: { 'x}': '#fff' } }],
    ['a semicolon', { colors: { x: 'red; background: blue' } }],
    ['a brace in a value', { colors: { x: 'red}' } }],
    ['an at sign', { colors: { x: '@import' } }],
    ['a backslash', { colors: { x: '\\75rl(x)' } }],
    ['a comment opener', { colors: { x: 'red /* x' } }],
    ['expression()', { colors: { x: 'EXPRESSION(alert(1))' } }],
    ['a deeply nested value', { a: { b: { c: 'url(x)' } } }],
  ])('refuses %s', (_name, variables) => {
    expect(findUnsafeStyleValues(variables).length).toBeGreaterThan(0);
  });

  it('accepts real values', () => {
    expect(
      findUnsafeStyleValues({
        typography: {
          font_family: "'Inter', sans-serif",
          'font_size.body': '11pt',
          line_height: 1.5,
        },
        colors: { text: '#333333', accent: 'rgba(0,0,0,.2)' },
        layout: {
          page: { margin_top: '15mm', allow_item_breaks: false },
          shadow: '0 2px 4px rgba(0,0,0,0.2)',
          gradient: 'linear-gradient(90deg, #000, #fff)',
        },
      }),
    ).toEqual([]);
  });

  it('accepts partial overrides, null and non-objects', () => {
    expect(findUnsafeStyleValues({ colors: { text: '#111' } })).toEqual([]);
    expect(findUnsafeStyleValues({})).toEqual([]);
    expect(findUnsafeStyleValues(null)).toEqual([]);
    expect(findUnsafeStyleValues(undefined)).toEqual([]);
  });

  it('names the offending path', () => {
    const [message] = findUnsafeStyleValues({ colors: { text: 'url(x)' } });
    expect(message).toContain('colors.text');
  });
});

describe('sanitizeRenderedHtml', () => {
  it('keeps what a template needs', () => {
    const html =
      '<div class="cv-container" data-deletable-item data-path="experience.0">' +
      '<span data-editable data-path="experience.0.job_title" title="t" aria-label="a">Dev</span>' +
      '<table><tbody><tr><td colspan="2" scope="col">x</td></tr></tbody></table>' +
      '<ol start="2"><li value="3">x</li></ol></div>';
    const out = sanitizeRenderedHtml(html);
    expect(out).toContain('class="cv-container"');
    expect(out).toContain('data-deletable-item');
    expect(out).toContain('data-path="experience.0"');
    expect(out).toContain('data-editable');
    expect(out).toContain('aria-label="a"');
    expect(out).toContain('colspan="2"');
    expect(out).toContain('start="2"');
  });

  it('keeps svg with a gradient', () => {
    const html =
      '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/><path d="M0 0L10 10" stroke="#000" stroke-width="1"/></svg>';
    const out = sanitizeRenderedHtml(html);
    expect(out).toContain('<linearGradient');
    expect(out).toContain('fill="url(#g)"');
    expect(out).toContain('viewbox="0 0 10 10"');
    expect(out).toContain('d="M0 0L10 10"');
    expect(out.match(/<stop /g)).toHaveLength(2);
    // self-closed shapes stay siblings
    expect(out).toContain('</rect><path');
  });

  it('adds target and rel to links', () => {
    const out = sanitizeRenderedHtml('<a href="https://x.test">x</a>');
    expect(out).toContain('href="https://x.test"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('overrides a link target and rel', () => {
    const out = sanitizeRenderedHtml(
      '<a href="https://x.test" target="_top" rel="opener">x</a>',
    );
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).not.toContain('_top');
  });

  it('removes scripts, handlers, frames and their text', () => {
    const out = sanitizeRenderedHtml(
      '<p onclick="a()">ok</p><script>alert(1)</script><iframe src="https://x.test">frame text</iframe>' +
        '<object data="x">obj text</object><embed src="x"><style>a{}</style><title>t text</title>' +
        '<svg onload="a()"><use href="#x"></use><foreignObject><p>x</p></foreignObject></svg>',
    );
    expect(out).not.toMatch(
      /script|onclick|onload|iframe|<object|<embed|<style|<use/i,
    );
    expect(out).not.toContain('frame text');
    expect(out).not.toContain('obj text');
    expect(out).not.toContain('t text');
    expect(out).toContain('ok');
  });

  it.each([
    '<SCRIPT>alert(1)</SCRIPT>',
    '<IMG SRC=x ONERROR=alert(1)>',
    '<image src=x onerror=alert(1)>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    '<svg></p><style><a title="</style><img src=x onerror=alert(1)>">',
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
    '<a href="x" onmouseover="alert(1)">x</a>',
    '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
    '<textarea><img src=x onerror=alert(1)></textarea>',
    '<xmp><img src=x onerror=alert(1)></xmp>',
  ])('leaves no executable markup from %s', (payload) => {
    const out = sanitizeRenderedHtml(payload);
    // Text and attribute values are escaped, so only real tags and attributes count
    expect(out).not.toMatch(/<(script|style)|<img[^>]+=/i);
    expect(findUnsafeMarkup(out)).toEqual([]);
  });

  it('keeps safe inline styles, so stored templates keep their look', () => {
    const out = sanitizeRenderedHtml(
      '<div style="color:red;margin:0 4px">x</div><a href="https://x.test" style="color:blue">y</a>',
    );
    expect(out).toContain('style="color:red;margin:0 4px"');
    expect(out).toContain('style="color:blue"');
    expect(out).toContain('target="_blank"');
  });

  it.each([
    ['url()', 'background:url(https://x.test)'],
    ['an escaped url()', 'background:\\75rl(https://x.test)'],
    ['image-set()', 'background:image-set("https://x.test" 1x)'],
    ['expression()', 'width:expression(alert(1))'],
    ['a comment', 'color:red/* */'],
    ['an at-rule', '@import "https://x.test"'],
  ])('drops an inline style with %s', (_name, style) => {
    const out = sanitizeRenderedHtml(`<div style='${style}'>x</div>`);
    expect(out).toBe('<div>x</div>');
  });

  it.each([
    ['fill', '<svg><rect fill="u\\72l(http://h/x.svg#a)"/></svg>'],
    ['stroke', '<svg><rect stroke="\\75rl(https://h/x.svg#a)"/></svg>'],
    ['clip-path', '<svg><rect clip-path="u\\72l(https://h/x.svg#a)"/></svg>'],
    ['mask', '<svg><rect mask="\\75 rl(https://h/x.svg#a)"/></svg>'],
  ])('drops an escaped url() in the %s of an svg shape', (name, html) => {
    const out = sanitizeRenderedHtml(html);
    expect(out).toContain('<rect');
    expect(out).not.toContain(`${name}=`);
    expect(out).not.toContain('h/x.svg');
  });

  it('drops anything that could open a connection or run code', () => {
    const out = sanitizeRenderedHtml(
      '<link rel="preconnect" href="https://x.test">' +
        '<link rel="dns-prefetch" href="https://x.test">' +
        '<meta http-equiv="refresh" content="0;url=https://x.test">' +
        '<a ping="https://x.test" href="https://y.test">a</a>' +
        '<video poster="https://x.test"></video><audio src="https://x.test"></audio>' +
        '<source src="https://x.test"><input autofocus onfocus="alert(1)">' +
        '<details ontoggle="alert(1)">d</details>' +
        '<svg><animate onbegin="alert(1)"></animate></svg>',
    );
    expect(out).not.toMatch(
      /<link|<meta|ping=|<video|<audio|<source|<input|ontoggle|<animate|onbegin|x\.test/i,
    );
    expect(out).toContain('https://y.test');
    expect(out).toContain('<details>d</details>');
  });

  it('removes unsafe inline styles and srcset', () => {
    const out = sanitizeRenderedHtml(
      '<div style="background:url(https://x)">x</div><img srcset="a 1x" src="data:image/png;base64,AA">',
    );
    expect(out).not.toContain('style');
    expect(out).not.toContain('srcset');
  });

  it('drops dangerous schemes', () => {
    const out = sanitizeRenderedHtml(
      '<a href="javascript:alert(1)">a</a><a href="&#106;avascript:alert(1)">b</a>' +
        '<a href=" java\nscript:alert(1)">c</a><a href="data:text/html,x">d</a><a href="//x.test">e</a>',
    );
    expect(out).not.toMatch(/javascript|data:|\/\/x\.test/i);
  });

  it('keeps mailto and tel links', () => {
    const out = sanitizeRenderedHtml(
      '<a href="mailto:a@b.test">a</a><a href="tel:+123">b</a>',
    );
    expect(out).toContain('mailto:a@b.test');
    expect(out).toContain('tel:+123');
  });

  it('keeps only inline image data in img src', () => {
    const data = sanitizeRenderedHtml(
      '<img src="data:image/png;base64,AA" alt="x" width="10">',
    );
    expect(data).toContain('src="data:image/png;base64,AA"');

    for (const src of [
      'https://x.test/a.png',
      '/api/me',
      'relative.png',
      'data:text/html,x',
      'javascript:alert(1)',
    ]) {
      expect(sanitizeRenderedHtml(`<img src="${src}">`)).not.toContain('src=');
    }
  });

  it('drops svg paint attributes that load something', () => {
    const out = sanitizeRenderedHtml(
      '<svg><rect fill="url(https://x.test/a.svg#a)" stroke="url(#ok)" clip-path="url(/x)" mask="URL(//x)"/></svg>',
    );
    expect(out).not.toMatch(/x\.test|clip-path|mask=/);
    expect(out).toContain('stroke="url(#ok)"');
  });

  it('escapes text so markup in data stays text', () => {
    const out = sanitizeRenderedHtml(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
    );
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;script&gt;');
  });
});

describe('sanitizeRenderedHtml scene background style', () => {
  const STYLE = '--scene:url(data:image/jpeg;base64,/9j/4AAQSkZJRg==)';

  it('keeps the exact background style on a data-scene element', () => {
    const out = sanitizeRenderedHtml(
      `<div data-scene="bg" style="${STYLE}">x</div>`,
    );
    expect(out).toContain(`style="${STYLE}"`);
  });

  it('removes the same style on an element without data-scene', () => {
    const out = sanitizeRenderedHtml(`<div style="${STYLE}">x</div>`);
    expect(out).not.toContain('style=');
  });

  it('removes a scene style that points at a web address', () => {
    const out = sanitizeRenderedHtml(
      '<div data-scene="bg" style="--scene:url(https://x.test/a.png)">x</div>',
    );
    expect(out).not.toContain('style=');
  });

  it('removes a scene style followed by another declaration', () => {
    const out = sanitizeRenderedHtml(
      `<div data-scene="bg" style="${STYLE};background:url(https://x.test)">x</div>`,
    );
    expect(out).not.toContain('style=');
  });
});

describe('HandlebarsService.compile sanitizes the render', () => {
  const service = new HandlebarsService();

  it('neutralises a hostile tagName passed to joinArray', () => {
    const template =
      '{{joinArray items "img src=x onerror=alert(1)" "c" ", " "items"}}';
    const out = service.compile(template, { items: ['a', 'b'] });
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('src=');
  });

  it('removes a script written by a template', () => {
    const out = service.compile('<p>{{a}}</p><script>alert(1)</script>', {
      a: 'hi',
    });
    expect(out).toBe('<p>hi</p>');
  });

  it('keeps the style an injected background scene spot gets', () => {
    const url = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const html = injectScenes('<header data-scene="bg">{{name}}</header>', {
      bg: { url, as: 'background', width: 64, height: 64 },
    });

    const out = service.compile(html, { name: 'Ann' });

    expect(out).toContain(
      `<header data-scene="bg" style="--scene:url(${url})">`,
    );
    expect(out).toContain('Ann');
  });

  it('keeps editable markers from joinArray', () => {
    const out = service.compile('{{joinArray items "span" "c" ", " "items"}}', {
      items: ['a'],
    });
    expect(out).toBe(
      '<span class="c" data-editable data-path="items.0">a</span>',
    );
  });
});

describe('UpdateCvCustomizationDto style_overrides', () => {
  const check = (style_overrides: unknown) =>
    validate(plainToInstance(UpdateCvCustomizationDto, { style_overrides }));

  it('refuses unsafe overrides', async () => {
    const errors = await check({
      colors: { text: '</style><script>1</script>' },
    });
    expect(errors.some((e) => e.property === 'style_overrides')).toBe(true);
  });

  it('accepts partial overrides', async () => {
    expect(await check({ colors: { text: '#111111' } })).toEqual([]);
    expect(await check({})).toEqual([]);
  });
});

describe('findUnsafeMarkup attribute names, img src and inline style', () => {
  it.each([
    [
      'an expression inside an attribute name',
      '<div on{{x}}click="a()">t</div>',
    ],
    ['an expression as an attribute', '<div {{attrs}}>t</div>'],
    ['a triple expression as an attribute', '<div {{{attrs}}}>t</div>'],
    [
      'a literal url with a field appended',
      '<img src="https://x.test/{{email}}">',
    ],
    ['two expressions in img src', '<img src="{{a}}{{b}}">'],
    ['text before an expression in img src', '<img src="/x/{{a}}">'],
  ])('refuses %s', (_name, html) => {
    expect(findUnsafeMarkup(html).length).toBeGreaterThan(0);
  });

  it('says Handlebars cannot build attribute names', () => {
    expect(findUnsafeMarkup('<div on{{x}}click="a()">t</div>')[0]).toContain(
      'Handlebars cannot build attribute names',
    );
  });

  it.each([
    [
      'control tags between attributes',
      '<div {{#if x}}class="a"{{/if}} id="b">t</div>',
    ],
    [
      'a triple expression as img src',
      '<img src="{{{about_me.photo}}}" alt="">',
    ],
    [
      'an expression with spaces around img src',
      '<img src=" {{about_me.photo}} " alt="">',
    ],
    ['a harmless inline style', '<div style="color:red;margin:0 4px">t</div>'],
    ['an expression in an inline style', '<div style="width:{{pct}}%">t</div>'],
  ])('keeps %s', (_name, html) => {
    expect(findUnsafeMarkup(html)).toEqual([]);
  });
});

describe('findUnsafeMarkup uses findUnsafeHandlebars', () => {
  it('reports a partial found by the Handlebars check', () => {
    expect(findUnsafeMarkup('<p>{{> evil}}</p>').length).toBeGreaterThan(0);
  });
});

describe('findUnsafeCss reads the source as a browser does', () => {
  it.each([
    [
      'a comment opener inside an escaped unquoted url()',
      '.x{background:u\\72l(#,/*);background:url(https://evil.example/x);/* */);}',
    ],
    [
      'the same with the url name written out',
      '.x{background:url(#,/*);background:url(https://evil.example/x);/* */);}',
    ],
    [
      'an @import with an escaped letter',
      '@im\\70 ort "https://evil.example/x";',
    ],
    [
      'an @import with an escape that has no hex digit',
      '@impor\\t "https://evil.example/x";',
    ],
    [
      'an escaped quote inside a string',
      '.x{content:"\\"/*"; background:url(https://evil.example/x); y:"*/"}',
    ],
    [
      'an escaped slash before a star',
      '.x{a:\\/* ;} .y{background:url(https://evil.example/x)} */',
    ],
  ])('refuses %s', (_name, css) => {
    expect(findUnsafeCss(css).length).toBeGreaterThan(0);
  });

  it.each([
    ['one long name', 'a'.repeat(200_000)],
    ['a long run of escapes', '\\aaaaaa'.repeat(30_000)],
    ['many open comments and strings', '"/*\'\\"'.repeat(30_000)],
  ])('reads %s in linear time', (_name, css) => {
    const start = Date.now();
    findUnsafeCss(css);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it.each([
    [
      'a comment between rules',
      'a { color: red; } /* the header */ b { x: y }',
    ],
    ['a comment inside a value', 'a { margin: 0 /* none */ 4px; }'],
    ['a comment with a colon and braces', '/* a: b; { } */ a { color: red; }'],
    ['a comment that names an @import', '/* @import "x" */ a { color: red; }'],
    [
      'a data image url that follows a comment',
      '/* logo */ a { background: url(data:image/png;base64,AA/BB); }',
    ],
    [
      'a media query with a comment',
      '@media print { /* print */ a { color: black; } }',
    ],
    ['an id url in a fill', 'a { fill: url( #g ); stroke: url("#h"); }'],
    ['a scroll-behavior', 'html { scroll-behavior: smooth; }'],
  ])('keeps %s', (_name, css) => {
    expect(findUnsafeCss(css)).toEqual([]);
  });
});

describe('findUnsafeCss comments and strings', () => {
  it('sees a url() that a comment opener inside a string would hide', () => {
    const css = 'a::after { content: "/*" url(https://x.test/a.png) "*/"; }';
    expect(findUnsafeCss(css).length).toBeGreaterThan(0);
  });

  it('sees the same url() when the CSS does not parse', () => {
    const css = 'a::after { content: "/*" url(https://x.test/a.png) "*/" ';
    expect(findUnsafeCss(css).length).toBeGreaterThan(0);
  });

  it('refuses a url() inside a comment that does not parse', () => {
    expect(
      findUnsafeCss('a { color: red; /* url(https://x.test) */ ').length,
    ).toBeGreaterThan(0);
  });

  it('keeps a parseable comment that mentions a url', () => {
    expect(
      findUnsafeCss('a { color: red; /* url(https://x.test) */ }'),
    ).toEqual([]);
  });

  it('keeps a comment opener inside a harmless string', () => {
    expect(findUnsafeCss('a::after { content: "/*"; }')).toEqual([]);
  });
});

describe('findUnsafeStyleValues prototype keys', () => {
  it.each([
    ['a dotted __proto__ key', { colors: { '__proto__.polluted': 'yes' } }],
    [
      'a dotted constructor key',
      { colors: { 'constructor.prototype.x': 'y' } },
    ],
    ['a prototype segment in the middle', { colors: { 'a.prototype.b': 'y' } }],
    ['a bare constructor key', { colors: { constructor: 'y' } }],
    [
      'an own __proto__ key from JSON',
      JSON.parse('{"colors":{"__proto__":{"polluted":"yes"}}}'),
    ],
  ])('refuses %s', (_name, variables) => {
    expect(findUnsafeStyleValues(variables).length).toBeGreaterThan(0);
  });

  it('keeps keys that only look similar', () => {
    expect(
      findUnsafeStyleValues({
        colors: {
          proto: '#111',
          'my.prototypes': '#222',
          constructors: '#333',
        },
      }),
    ).toEqual([]);
  });

  it.each([
    ['image-set()', 'image-set("a.png" 1x)'],
    ['src()', 'src("a.png")'],
  ])('refuses %s in a value', (_name, value) => {
    expect(
      findUnsafeStyleValues({ colors: { x: value } }).length,
    ).toBeGreaterThan(0);
  });
});

describe('findUnsafeHandlebars', () => {
  it.each([
    ['an inline decorator block', '{{#*inline "p"}}x{{/inline}}{{> p}}'],
    ['a decorator', '{{*foo}}'],
    ['a partial', '{{> something}}'],
    ['a dynamic partial', '{{> (lookup . "k")}}'],
    ['a partial block that is not section', '{{#> other "x"}}{{/other}}'],
    ['a section placeholder with a body', '{{#> section "x"}}text{{/section}}'],
    [
      'a section placeholder with two params',
      '{{#> section "x" "y"}}{{/section}}',
    ],
    ['a section placeholder with a path param', '{{#> section x}}{{/section}}'],
    ['__proto__ in an expression', '{{__proto__}}'],
    ['constructor in a nested path', '{{about_me.constructor.name}}'],
    ['prototype after this', '{{this.prototype}}'],
    ['__defineGetter__', '{{a.__defineGetter__}}'],
    ['__lookupSetter__ in a segment literal', '{{a.[__lookupSetter__]}}'],
    ['a forbidden segment in a helper param', '{{eq a.constructor "x"}}'],
    ['a forbidden segment in a hash value', '{{formatDate a x=b.__proto__}}'],
    [
      'a forbidden segment in a subexpression',
      '{{#if (eq a.__proto__ 1)}}x{{/if}}',
    ],
    [
      'a forbidden segment in an else branch',
      '{{#if a}}x{{else}}{{b.constructor}}{{/if}}',
    ],
    ['lookup', '{{lookup a "b"}}'],
    ['lookup as a subexpression', '{{#if (lookup a "b")}}x{{/if}}'],
    ['log', '{{log a}}'],
    ['an unknown helper with params', '{{shout a}}'],
    ['an unknown helper block with params', '{{#shout a}}x{{/shout}}'],
    ['an unknown subexpression', '{{#if (shout a)}}x{{/if}}'],
    ['an unknown helper with only a hash', '{{shout x=1}}'],
    [
      'an unknown helper nested in a registered one',
      '{{formatDate (shout a)}}',
    ],
  ])('refuses %s', (_name, source) => {
    expect(findUnsafeHandlebars(source).length).toBeGreaterThan(0);
  });

  it.each([
    ['a bare field', '{{summary}}'],
    ['a dotted field', '{{about_me.full_name}}'],
    ['a triple field', '{{{about_me.photo}}}'],
    [
      'a context block without params',
      '{{#about_me}}{{full_name}}{{/about_me}}',
    ],
    ['each with else', '{{#each items}}{{this}}{{else}}none{{/each}}'],
    ['else if', '{{#if a}}1{{else if b}}2{{else}}3{{/if}}'],
    ['with', '{{#with about_me}}{{full_name}}{{/with}}'],
    ['unless', '{{#unless a}}x{{/unless}}'],
    [
      'registered helpers',
      '{{formatDate start_date end_date}}{{toLowerCase a}}',
    ],
    ['nested subexpressions', '{{#if (and (eq a "x") (not b))}}y{{/if}}'],
    ['joinArray', '{{joinArray items "span" "c" ", " "items"}}'],
    [
      'findByProperty in a subexpression',
      '{{#with (findByProperty langs "name" "English")}}{{level}}{{/with}}',
    ],
    [
      'ordered_sections in each',
      '{{#each (ordered_sections "a,b")}}{{key}}{{/each}}',
    ],
    ['render_section', '{{#render_section "skills"}}x{{/render_section}}'],
    ['the section placeholder', '{{#> section "experience"}}{{/section}}'],
    [
      '@index and ../ paths',
      '{{#each a}}{{#each b}}{{@index}}{{../name}}{{/each}}{{/each}}',
    ],
    ['a comment', '{{!-- {{> hidden}} --}}x'],
    ['plain html', '<p>no handlebars</p>'],
  ])('keeps %s', (_name, source) => {
    expect(findUnsafeHandlebars(source)).toEqual([]);
  });

  it('gives no messages for a parse error, the syntax check reports it', () => {
    expect(findUnsafeHandlebars('{{#if a}}unclosed')).toEqual([]);
    expect(findUnsafeHandlebars('{{> }}}')).toEqual([]);
  });

  it('names the problem for an author', () => {
    expect(findUnsafeHandlebars('{{shout a}}')[0]).toContain('"shout"');
    expect(findUnsafeHandlebars('{{a.constructor}}')[0]).toContain(
      '"constructor"',
    );
    expect(findUnsafeHandlebars('{{> p}}')[0]).toContain('partial');
    expect(findUnsafeHandlebars('{{*x}}')[0]).toContain('decorator');
  });

  it('keeps ALLOWED_HELPERS equal to the helpers HandlebarsService registers', () => {
    new HandlebarsService();
    // Built-ins that authors may not use, or that are internal to Handlebars
    const notForAuthors = new Set([
      'helperMissing',
      'blockHelperMissing',
      'lookup',
      'log',
    ]);
    const registered = Object.keys(Handlebars.helpers)
      .filter((name) => !notForAuthors.has(name))
      .sort();
    expect([...ALLOWED_HELPERS].sort()).toEqual(registered);
  });
});

describe('sanitizeRenderedHtml widened allowlist', () => {
  it.each([
    ['ins', '<ins>a</ins>'],
    ['del', '<del>a</del>'],
    ['label', '<label>a</label>'],
    ['center', '<center>a</center>'],
    ['font', '<font>a</font>'],
    ['big', '<big>a</big>'],
    ['tt', '<tt>a</tt>'],
    ['strike', '<strike>a</strike>'],
  ])('keeps the %s element', (_name, html) => {
    expect(sanitizeRenderedHtml(html)).toBe(html);
    expect(findUnsafeMarkup(html)).toEqual([]);
  });

  it('keeps the svg pattern element', () => {
    const html =
      '<svg><defs><pattern id="p" patternUnits="userSpaceOnUse" patternTransform="rotate(45)" width="4" height="4"><rect width="2" height="2" fill="#000"/></pattern></defs><rect width="10" height="10" fill="url(#p)"/></svg>';
    const out = sanitizeRenderedHtml(html);
    expect(out).toContain('<pattern');
    expect(out).toContain('patternunits="userSpaceOnUse"');
    expect(out).toContain('patterntransform="rotate(45)"');
    expect(out).toContain('fill="url(#p)"');
    expect(findUnsafeMarkup(html)).toEqual([]);
  });

  it('keeps details open', () => {
    expect(
      sanitizeRenderedHtml('<details open><summary>s</summary>x</details>'),
    ).toContain('<details open>');
  });

  it.each([
    'table',
    'tr',
    'td',
    'th',
    'col',
    'colgroup',
    'tbody',
    'thead',
    'tfoot',
  ])('keeps presentation attributes on %s', (tag) => {
    const attrs =
      'width="10" height="5" align="center" valign="top" border="1" cellpadding="2" cellspacing="3" bgcolor="#eee"';
    const out = sanitizeRenderedHtml(`<${tag} ${attrs}></${tag}>`);
    for (const name of [
      'width',
      'height',
      'align',
      'valign',
      'border',
      'cellpadding',
      'cellspacing',
      'bgcolor',
    ]) {
      expect(out).toContain(`${name}=`);
    }
  });

  it('still drops the background attribute, which loads a URL', () => {
    const out = sanitizeRenderedHtml(
      '<table background="https://x.test/a.png"><tr><td background="https://x.test/b.png">x</td></tr></table>',
    );
    expect(out).not.toMatch(/background|x\.test/);
  });

  it('keeps cite and datetime on ins and del, and checks the cite scheme', () => {
    for (const tag of ['ins', 'del']) {
      const ok = sanitizeRenderedHtml(
        `<${tag} cite="https://x.test/why" datetime="2024-01-01">a</${tag}>`,
      );
      expect(ok).toContain('cite="https://x.test/why"');
      expect(ok).toContain('datetime="2024-01-01"');
      const bad = sanitizeRenderedHtml(
        `<${tag} cite="javascript:alert(1)">a</${tag}>`,
      );
      expect(bad).not.toContain('javascript');
      expect(bad).not.toContain('cite');
    }
  });

  it('keeps label for and font color, face and size', () => {
    expect(sanitizeRenderedHtml('<label for="x">a</label>')).toContain(
      'for="x"',
    );
    const out = sanitizeRenderedHtml(
      '<font color="#333" face="Inter" size="3">a</font>',
    );
    expect(out).toContain('color="#333"');
    expect(out).toContain('face="Inter"');
    expect(out).toContain('size="3"');
  });

  it('keeps the added svg text and paint attributes', () => {
    const attrs: Record<string, string> = {
      'text-anchor': 'middle',
      'font-size': '12',
      'font-family': 'Inter',
      'font-weight': '700',
      'font-style': 'italic',
      'letter-spacing': '1',
      'fill-opacity': '0.5',
      'stroke-opacity': '0.5',
      'stroke-miterlimit': '4',
      dx: '1',
      dy: '2',
      rotate: '10',
    };
    const text = Object.entries(attrs)
      .map(([k, v]) => `${k}="${v}"`)
      .join(' ');
    const out = sanitizeRenderedHtml(
      `<svg><text x="1" y="2" ${text}>a</text><tspan ${text}>b</tspan><path d="M0 0" ${text}/></svg>`,
    );
    for (const [k, v] of Object.entries(attrs)) {
      expect(out.split(`${k}="${v}"`).length - 1).toBe(3);
    }
  });
});
