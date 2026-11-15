import {
  cvNotFound,
  publicTemplateReadOnly,
  templateAccessDenied,
  templateNotFound,
} from './cv-errors';

describe('cv errors', () => {
  it('names a CV that is not found, with its id as a param', () => {
    const error = cvNotFound('cv-1');

    expect(error.getStatus()).toBe(404);
    expect(error.message).toBe('CV with ID cv-1 not found for this user.');
    expect(error.getResponse()).toEqual({
      message: 'CV with ID cv-1 not found for this user.',
      code: 'CV_ID_NOT_FOUND',
      params: { cvId: 'cv-1' },
    });
  });

  it('names a template that is not found, with its id as a param', () => {
    const error = templateNotFound('tpl-1');

    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual({
      message: 'Template with ID tpl-1 not found',
      code: 'TEMPLATE_ID_NOT_FOUND',
      params: { templateId: 'tpl-1' },
    });
  });

  it('keeps the message the repository code matches on', () => {
    expect(templateAccessDenied().message).toBe(
      'Template not found or access denied',
    );
    expect(templateAccessDenied().getResponse()).toMatchObject({
      code: 'TEMPLATE_ACCESS_DENIED',
    });
    expect(publicTemplateReadOnly().getStatus()).toBe(403);
    expect(publicTemplateReadOnly().getResponse()).toMatchObject({
      code: 'TEMPLATE_PUBLIC_READ_ONLY',
    });
  });
});
