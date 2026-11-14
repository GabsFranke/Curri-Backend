import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import { HandlebarsService } from './handlebars.service';
import { TemplatesService } from './templates.service';
import { SAMPLE_PERSONAS, portraitOf } from './sample-cv/sample-cv';

const USER = 'auth0|user-1';
const HTML = '<img src="{{about_me.photo}}"><b>{{about_me.full_name}}</b>';
const UPLOAD = 'data:image/jpeg;base64,/9j/4AAQ';

describe('TemplatesService.renderTemplate and the photo', () => {
  const build = (
    dataUriFor: jest.Mock,
    templateHtml = HTML,
    hasPhotoSpot?: boolean,
  ) => {
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    // No such template row: the sample is the first persona's
    const prisma = {
      template: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const handlebars = new HandlebarsService();
    const compile = jest.spyOn(handlebars, 'compile');
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      handlebars,
      {} as never,
      {} as never,
      { dataUriFor } as never,
      {} as never,
    );
    jest.spyOn(service, 'composeTemplate').mockResolvedValue({
      html: templateHtml,
      has_photo_spot: hasPhotoSpot,
    } as never);
    return { service, logger, compile };
  };

  it("overwrites an about_me.photo in the request with the user's photo", async () => {
    const dataUriFor = jest.fn().mockResolvedValue(UPLOAD);
    const { service } = build(dataUriFor);

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann', photo: 'https://evil.example/x.png' },
    });

    expect(dataUriFor).toHaveBeenCalledWith(USER, undefined);
    expect(html).toContain(`src="${UPLOAD}"`);
    expect(html).not.toContain('evil.example');
    expect(html).toContain('<b>Ann</b>');
  });

  it('asks for the photo of the CV the data is from', async () => {
    const dataUriFor = jest.fn().mockResolvedValue(UPLOAD);
    const { service } = build(dataUriFor);

    const { html } = await service.renderTemplate(
      't1',
      USER,
      { about_me: { full_name: 'Ann' } },
      'cv-1',
    );

    expect(dataUriFor).toHaveBeenCalledWith(USER, 'cv-1');
    expect(html).toContain(`src="${UPLOAD}"`);
  });

  it('shows the placeholder when the user has no photo', async () => {
    const { service } = build(jest.fn().mockResolvedValue(null));

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann' },
    });

    expect(html).toContain(`src="${PLACEHOLDER_PHOTO}"`);
  });

  it('still renders with the placeholder when the photo cannot be read, and logs an error', async () => {
    const { service, logger } = build(
      jest.fn().mockRejectedValue(new Error('storage down')),
    );

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann' },
    });

    expect(html).toContain(`src="${PLACEHOLDER_PHOTO}"`);
    expect(html).toContain('<b>Ann</b>');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('storage down'),
    );
  });

  it('renders once, with the photo, when the template is stored with a photo spot', async () => {
    const dataUriFor = jest.fn().mockResolvedValue(UPLOAD);
    const { service, compile } = build(dataUriFor, HTML, true);

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann' },
    });

    expect(compile).toHaveBeenCalledTimes(1);
    expect(html).toContain(`src="${UPLOAD}"`);
  });

  it('renders once, with the placeholder, when a template with a photo spot meets a user with no photo', async () => {
    const { service, compile } = build(
      jest.fn().mockResolvedValue(null),
      HTML,
      true,
    );

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann' },
    });

    expect(compile).toHaveBeenCalledTimes(1);
    expect(html).toContain(`src="${PLACEHOLDER_PHOTO}"`);
  });

  it('renders again with the photo when a template not stored with a photo spot prints the placeholder', async () => {
    const dataUriFor = jest.fn().mockResolvedValue(UPLOAD);
    const { service, compile } = build(dataUriFor, HTML, false);

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann' },
    });

    expect(compile).toHaveBeenCalledTimes(2);
    expect(html).toContain(`src="${UPLOAD}"`);
  });

  it('never reads the photo for a template without a photo spot, even when the read would fail', async () => {
    const dataUriFor = jest.fn().mockRejectedValue(new Error('storage down'));
    const { service, logger } = build(
      dataUriFor,
      '<b>{{about_me.full_name}}</b>',
    );

    const { html } = await service.renderTemplate('t1', USER, {
      about_me: { full_name: 'Ann' },
    });

    expect(dataUriFor).not.toHaveBeenCalled();
    expect(html).toBe('<b>Ann</b>');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('maps a template that does not compile to a 422 with the photo read in between', async () => {
    const { service } = build(
      jest.fn().mockResolvedValue(UPLOAD),
      '{{#if}}<img src="{{about_me.photo}}">',
    );

    await expect(
      service.renderTemplate('t1', USER, { about_me: {} }),
    ).rejects.toMatchObject({
      response: { code: 'TEMPLATE_RENDER_FAILED' },
    });
  });

  it("renders a persona's sample CV, with their portrait, and reads no photo, when there is no data", async () => {
    const dataUriFor = jest.fn();
    const { service } = build(dataUriFor);
    const persona = SAMPLE_PERSONAS[0];

    const { html } = await service.renderTemplate('t1', USER);

    expect(dataUriFor).not.toHaveBeenCalled();
    expect(html).toContain(`src="${portraitOf(persona.id)}"`);
    expect(html).toContain(`<b>${persona.cv.about_me.full_name}</b>`);
  });
});
