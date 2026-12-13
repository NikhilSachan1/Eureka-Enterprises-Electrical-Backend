import { DataSource, EntityManager, Not } from 'typeorm';
import { ApplicationInterviewEntity } from '../interviews/entities/application-interview.entity';
import { InterviewStatus } from '../interviews/constants/interview.constants';
import { JobApplicationSkipEntity } from './entities/job-application-skip.entity';
import { ApplicationSkipStage } from './constants/job-application.constants';

type TDb = DataSource | EntityManager;

const latestRound = async (
  db: TDb,
  applicationId: string,
): Promise<ApplicationInterviewEntity | null> =>
  await db.getRepository(ApplicationInterviewEntity).findOne({
    where: { applicationId, status: Not(InterviewStatus.CANCELLED) },
    order: { createdAt: 'DESC' },
  });

const latestInterviewSkip = async (
  db: TDb,
  applicationId: string,
): Promise<JobApplicationSkipEntity | null> =>
  await db.getRepository(JobApplicationSkipEntity).findOne({
    where: { applicationId, stage: ApplicationSkipStage.INTERVIEW },
    order: { createdAt: 'DESC' },
  });

/** HR skipped the interviews after the latest round, or before any round. */
export const isInterviewSkipped = async (db: TDb, applicationId: string): Promise<boolean> => {
  const [round, skip] = await Promise.all([
    latestRound(db, applicationId),
    latestInterviewSkip(db, applicationId),
  ]);
  return !!skip && (!round || skip.createdAt > round.createdAt);
};

/** An offer can go out: the latest round was passed, or the interviews were skipped after it. */
export const isReadyForOffer = async (db: TDb, applicationId: string): Promise<boolean> => {
  const [round, skip] = await Promise.all([
    latestRound(db, applicationId),
    latestInterviewSkip(db, applicationId),
  ]);
  if (skip && (!round || skip.createdAt > round.createdAt)) return true;
  return round?.status === InterviewStatus.PASSED;
};
