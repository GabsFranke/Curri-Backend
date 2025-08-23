import { CvService } from 'src/cv/cv.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { TemplatesService } from 'src/cv/templates.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { CreateCvMetadataTool } from './create-cv-metadata.tool';
import { GetCvByIdTool } from './get_cv_by_id.tool';
import { GetUserProfileTool } from '../../get_user_profile_tool';
import { ListAvailableCvTemplatesTool } from './list_available_cv_templates_tool';
import { ListUserCvsTool } from './list_user_cvs_tool';

/**
 * Creates a toolkit for foundational, cross-cutting CV operations.
 * This toolkit includes tools for creating drafts, listing templates,
 * fetching user profiles and CVs, and generating final PDF documents.
 *
 * @param cvService - The service for interacting with CV data.
 * @param profileDataService - The service for interacting with user profile data.
 * @param templatesService - The service for managing CV templates.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of foundational tools.
 */
export const createFoundationalToolkit = (
  cvService: CvService,
  profileDataService: ProfileDataService,
  templatesService: TemplatesService,
  authUserId: string,
  chat_session_id: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return [
    new CreateCvMetadataTool(
      cvService,
      authUserId,
      chat_session_id,
      cvOperationQueue,
    ),
    new GetCvByIdTool(cvService, authUserId),
    new GetUserProfileTool(profileDataService, authUserId),
    new ListAvailableCvTemplatesTool(templatesService),
    new ListUserCvsTool(cvService, authUserId),
  ];
};
