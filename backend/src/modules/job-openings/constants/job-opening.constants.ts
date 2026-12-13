export enum JobOpeningStatus {
  DRAFT = 'DRAFT',
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

export enum JobEmploymentType {
  FULL_TIME = 'FULL_TIME',
  CONTRACT = 'CONTRACT',
  INTERNSHIP = 'INTERNSHIP',
  APPRENTICESHIP = 'APPRENTICESHIP',
}

export enum JobOpeningSortFields {
  CREATED_AT = 'createdAt',
  TITLE = 'title',
  STATUS = 'status',
  APPLICATION_DEADLINE = 'applicationDeadline',
  PUBLISHED_AT = 'publishedAt',
}

/** Columns the public careers API may return. Internal audit columns and hidden salary stay out. */
export const PUBLIC_JOB_OPENING_FIELDS = [
  'id',
  'title',
  'designation',
  'location',
  'employmentType',
  'experienceMinYears',
  'experienceMaxYears',
  'salaryMin',
  'salaryMax',
  'showSalary',
  'openings',
  'qualifications',
  'skills',
  'description',
  'responsibilities',
  'requirements',
  'applicationDeadline',
  'publishedAt',
] as const;

export const JOB_OPENING_ERRORS = {
  NOT_FOUND: 'Job opening not found',
  EXPERIENCE_RANGE: 'Maximum experience cannot be less than minimum experience',
  SALARY_RANGE: 'Maximum salary cannot be less than minimum salary',
  DEADLINE_PASSED: 'Application deadline is in the past — change it before opening this job',
  SAME_STATUS: 'Job opening is already {status}',
  REOPEN_DRAFT: 'A closed job cannot be moved back to draft',
  INVALID_CONFIG_VALUE: 'Invalid {field}: "{value}". Choose one from the {field} list',
} as const;

export const JOB_OPENING_DTO_ERRORS = {
  INVALID_STATUS: `Invalid status. Choose one of: ${Object.values(JobOpeningStatus).join(', ')}`,
  INVALID_EMPLOYMENT_TYPE: `Invalid employment type. Choose one of: ${Object.values(
    JobEmploymentType,
  ).join(', ')}`,
  INVALID_SORT_FIELD: `Invalid sort field. Choose one of: ${Object.values(
    JobOpeningSortFields,
  ).join(', ')}`,
} as const;

export const JOB_OPENING_RESPONSES = {
  CREATED: 'Job opening created successfully',
  UPDATED: 'Job opening updated successfully',
  STATUS_UPDATED: 'Job opening status updated successfully',
  DELETED: 'Job opening deleted successfully',
} as const;

export const JOB_OPENING_PERMISSIONS = {
  CREATE: 'recruitment.jobs.create',
  VIEW: 'recruitment.jobs.view-list',
  UPDATE: 'recruitment.jobs.update',
  DELETE: 'recruitment.jobs.delete',
} as const;
