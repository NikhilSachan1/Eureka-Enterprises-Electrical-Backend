import { EntityManager, In } from 'typeorm';
import { ApplicationActorType } from '../job-applications/constants/job-application.constants';
import { ApplicationJoiningEntity } from './entities/application-joining.entity';
import { JoiningEventKind, JoiningStatus } from './constants/joining.constants';
import { JoiningEventEntry } from './joining.types';

/**
 * Joining rules other modules apply inside their own transaction. They touch only the joining
 * table, so the offer and application services can call them without importing the joining module.
 */

const pushEvent = (
  joining: ApplicationJoiningEntity,
  event: Omit<JoiningEventEntry, 'at' | 'issueNumber'>,
  issueNumber: number,
): JoiningEventEntry[] => [...(joining.events ?? []), { ...event, at: new Date(), issueNumber }];

/**
 * The accepted offer's terms changed: a letter not yet joined on is issued again, with the new
 * terms, and the candidate accepts it again.
 */
export const reissueJoiningLetter = async (
  em: EntityManager,
  applicationId: string,
  userId: string,
  reason: string,
): Promise<void> => {
  const repo = em.getRepository(ApplicationJoiningEntity);
  const joining = await repo.findOne({
    where: { applicationId, status: In([JoiningStatus.SENT, JoiningStatus.ACCEPTED]) },
  });
  if (!joining) return;
  const issueNumber = joining.issueNumber + 1;
  await repo.update(
    { id: joining.id },
    {
      status: JoiningStatus.SENT,
      issueNumber,
      issuedAt: new Date(),
      letterKey: null,
      acceptedAt: null,
      updatedBy: userId,
      events: pushEvent(
        joining,
        {
          kind: JoiningEventKind.REISSUED,
          actorType: ApplicationActorType.HR,
          by: userId,
          note: reason,
        },
        issueNumber,
      ),
    },
  );
};

/** The application was rejected: a letter not yet joined on is cancelled with it. */
export const cancelJoiningLetter = async (
  em: EntityManager,
  applicationId: string,
  userId: string,
  reason: string | null,
): Promise<void> => {
  const repo = em.getRepository(ApplicationJoiningEntity);
  const joining = await repo.findOne({
    where: { applicationId, status: In([JoiningStatus.SENT, JoiningStatus.ACCEPTED]) },
  });
  if (!joining) return;
  await repo.update(
    { id: joining.id },
    {
      status: JoiningStatus.CANCELLED,
      updatedBy: userId,
      events: pushEvent(
        joining,
        {
          kind: JoiningEventKind.CANCELLED,
          actorType: ApplicationActorType.HR,
          by: userId,
          note: reason,
        },
        joining.issueNumber,
      ),
    },
  );
};

/** The live letter's status of each application, for the candidate's application cards. */
export const liveJoiningStatuses = async (
  em: EntityManager,
  applicationIds: string[],
): Promise<Map<string, JoiningStatus>> => {
  if (!applicationIds.length) return new Map();
  const rows = await em.getRepository(ApplicationJoiningEntity).find({
    where: {
      applicationId: In(applicationIds),
      status: In([JoiningStatus.SENT, JoiningStatus.ACCEPTED, JoiningStatus.JOINED]),
    },
  });
  return new Map(rows.map((row) => [row.applicationId, row.status]));
};
