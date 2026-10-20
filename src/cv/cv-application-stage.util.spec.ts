import { CvApplicationStage, CvApplicationStatus } from '@prisma/client';
import { nextApplicationStage } from './cv-application-stage.util';

const { APPLIED, INTERVIEWING, OFFER, REJECTED, WITHDRAWN, ACCEPTED } =
  CvApplicationStatus;
const Stage = CvApplicationStage;

describe('nextApplicationStage', () => {
  it.each([
    // An open status says where the application is, whatever came before.
    [APPLIED, Stage.APPLIED, Stage.APPLIED],
    [APPLIED, Stage.OFFER, Stage.APPLIED],
    [INTERVIEWING, Stage.APPLIED, Stage.INTERVIEWING],
    [INTERVIEWING, Stage.OFFER, Stage.INTERVIEWING],
    [OFFER, Stage.APPLIED, Stage.OFFER],
    [OFFER, Stage.INTERVIEWING, Stage.OFFER],
    [ACCEPTED, Stage.APPLIED, Stage.OFFER],
    [ACCEPTED, Stage.OFFER, Stage.OFFER],
    // A closed status keeps the stage it closed at.
    [REJECTED, Stage.APPLIED, Stage.APPLIED],
    [REJECTED, Stage.INTERVIEWING, Stage.INTERVIEWING],
    [REJECTED, Stage.OFFER, Stage.OFFER],
    [WITHDRAWN, Stage.APPLIED, Stage.APPLIED],
    [WITHDRAWN, Stage.INTERVIEWING, Stage.INTERVIEWING],
    [WITHDRAWN, Stage.OFFER, Stage.OFFER],
  ])('%s after stage %s is stage %s', (status, previousStage, stage) => {
    expect(nextApplicationStage(status, previousStage)).toBe(stage);
  });

  it.each([
    // Rejected after interviews.
    [[APPLIED, INTERVIEWING, REJECTED], Stage.INTERVIEWING],
    // Back to Applied is a correction: rejected after applying.
    [[APPLIED, INTERVIEWING, APPLIED, REJECTED], Stage.APPLIED],
    // A declined offer.
    [[APPLIED, INTERVIEWING, OFFER, WITHDRAWN], Stage.OFFER],
  ])('the statuses %j end at stage %s', (statuses, expected) => {
    // A new application takes the rule with the previous stage APPLIED.
    let stage: CvApplicationStage = Stage.APPLIED;
    for (const status of statuses) {
      stage = nextApplicationStage(status, stage);
    }

    expect(stage).toBe(expected);
  });
});
