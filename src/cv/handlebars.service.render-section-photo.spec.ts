import { HandlebarsService } from './handlebars.service';

describe('render_section and the photo', () => {
  const service = new HandlebarsService();
  const template =
    '{{#render_section "about_me"}}<header>{{about_me.full_name}}<img src="{{about_me.photo}}"></header>{{else}}<i>hidden</i>{{/render_section}}';
  const visible = { section_visibility: { about_me: true } };

  it('keeps an about_me with only a photo hidden', () => {
    const html = service.compile(template, {
      ...visible,
      about_me: { photo: 'data:image/jpeg;base64,AAAA' },
    });

    expect(html).toBe('<i>hidden</i>');
  });

  it('keeps an about_me with a blank name and a photo hidden', () => {
    const html = service.compile(template, {
      ...visible,
      about_me: {
        full_name: '  ',
        links: [],
        photo: 'data:image/jpeg;base64,AAAA',
      },
    });

    expect(html).toBe('<i>hidden</i>');
  });

  it('shows an about_me with content, photo included', () => {
    const html = service.compile(template, {
      ...visible,
      about_me: { full_name: 'Ann', photo: 'data:image/jpeg;base64,AAAA' },
    });

    expect(html).toContain('<header>Ann');
    expect(html).toContain('src="data:image/jpeg;base64,AAAA"');
  });

  it('still counts a photo key as content in other sections', () => {
    const html = service.compile(
      '{{#render_section "summary"}}shown{{else}}hidden{{/render_section}}',
      {
        section_visibility: { summary: true },
        summary: { photo: 'x' },
      },
    );

    expect(html).toBe('shown');
  });
});
