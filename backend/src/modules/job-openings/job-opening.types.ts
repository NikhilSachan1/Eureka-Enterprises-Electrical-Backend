import { JobOpeningEntity } from './entities/job-opening.entity';
import { PUBLIC_JOB_OPENING_FIELDS } from './constants/job-opening.constants';

/**
 * What the careers page receives: salary fields are null unless HR chose to show them, and the
 * designation and degree codes come with their labels (the public site has no config access).
 */
export type PublicJobOpening = Pick<
  JobOpeningEntity,
  (typeof PUBLIC_JOB_OPENING_FIELDS)[number]
> & {
  designationLabel: string | null;
  qualificationLabels: string[];
};

/** The job shown with a candidate's application; kept after the job closes or is deleted. */
export interface JobOpeningSummary {
  id: string;
  title: string;
  /** The designation code from the configuration list. */
  designation: string | null;
  designationLabel: string | null;
  location: string;
  employmentType: string;
  /** Open and before its deadline. */
  isAcceptingApplications: boolean;
}

/** One option of a configuration dropdown. */
export interface ConfigOption {
  label: string;
  value: string;
}

/** Designation and degree options, loaded once per request. */
export interface JobOpeningConfigOptions {
  designations: ConfigOption[];
  degrees: ConfigOption[];
}

/** The numeric pairs checked for min <= max on create and update. */
export type JobOpeningRanges = Partial<
  Pick<JobOpeningEntity, 'experienceMinYears' | 'experienceMaxYears' | 'salaryMin' | 'salaryMax'>
>;
