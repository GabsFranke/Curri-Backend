import { ForbiddenException, NotFoundException } from '@nestjs/common';

/** 404 for a CV that is not the user's (or does not exist). */
export const cvNotFound = (cvId: string): NotFoundException =>
  new NotFoundException({
    message: `CV with ID ${cvId} not found for this user.`,
    code: 'CV_ID_NOT_FOUND',
    params: { cvId },
  });

/** 404 for a template that does not exist. */
export const templateNotFound = (templateId: string): NotFoundException =>
  new NotFoundException({
    message: `Template with ID ${templateId} not found`,
    code: 'TEMPLATE_ID_NOT_FOUND',
    params: { templateId },
  });

/** 403 for a template the user does not own or cannot see. */
export const templateAccessDenied = (): ForbiddenException =>
  new ForbiddenException({
    message: 'Template not found or access denied',
    code: 'TEMPLATE_ACCESS_DENIED',
  });

/** 403 for a write to a public template. */
export const publicTemplateReadOnly = (): ForbiddenException =>
  new ForbiddenException({
    message:
      'Cannot modify public templates. Please duplicate the template first to create your own editable copy.',
    code: 'TEMPLATE_PUBLIC_READ_ONLY',
  });
