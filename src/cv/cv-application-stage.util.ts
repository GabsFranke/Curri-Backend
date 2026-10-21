import { CvApplicationStage, CvApplicationStatus } from '@prisma/client';

/**
 * An application's `stage` after its status becomes `status`: the last open
 * stage it had. An open status says exactly where the application is (moving
 * back is a correction; ACCEPTED is at OFFER); REJECTED and WITHDRAWN keep
 * `previousStage`, the stage it closed at. A new application takes the rule
 * with `previousStage` APPLIED.
 */
export function nextApplicationStage(
  status: CvApplicationStatus,
  previousStage: CvApplicationStage,
): CvApplicationStage {
  switch (status) {
    case CvApplicationStatus.APPLIED:
      return CvApplicationStage.APPLIED;
    case CvApplicationStatus.INTERVIEWING:
      return CvApplicationStage.INTERVIEWING;
    case CvApplicationStatus.OFFER:
    case CvApplicationStatus.ACCEPTED:
      return CvApplicationStage.OFFER;
    case CvApplicationStatus.REJECTED:
    case CvApplicationStatus.WITHDRAWN:
      return previousStage;
  }
}
