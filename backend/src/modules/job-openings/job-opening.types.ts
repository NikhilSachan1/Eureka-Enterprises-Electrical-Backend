import { JobOpeningEntity } from './entities/job-opening.entity';
import { PUBLIC_JOB_OPENING_FIELDS } from './constants/job-opening.constants';

/** What the careers page receives: salary fields are null unless HR chose to show them. */
export type PublicJobOpening = Pick<JobOpeningEntity, (typeof PUBLIC_JOB_OPENING_FIELDS)[number]>;

/** The numeric pairs checked for min <= max on create and update. */
export type JobOpeningRanges = Partial<
  Pick<JobOpeningEntity, 'experienceMinYears' | 'experienceMaxYears' | 'salaryMin' | 'salaryMax'>
>;
