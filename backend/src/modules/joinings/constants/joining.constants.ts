import { JobEmploymentType } from '../../job-openings/constants/job-opening.constants';
import { CandidateDocumentType } from '../../candidates/constants/candidate-profile.constants';
import { ApplicationHistoryKind } from '../../job-applications/constants/job-application.constants';

/** Where a joining letter stands. One letter per application is live at a time. */
export enum JoiningStatus {
  /** With the candidate, waiting for them to accept it. */
  SENT = 'SENT',
  /** The candidate accepted it; HR marks the joining on or after the joining date. */
  ACCEPTED = 'ACCEPTED',
  /** The candidate joined and is now an employee. */
  JOINED = 'JOINED',
  /** Closed when the application was rejected; a new letter can be sent after a reopen. */
  CANCELLED = 'CANCELLED',
}

/** One step in the life of a joining letter. */
export enum JoiningEventKind {
  SENT = 'SENT',
  ACCEPTED = 'ACCEPTED',
  /** The offer terms changed after the letter went out: a new issue goes to the candidate. */
  REISSUED = 'REISSUED',
  JOINED = 'JOINED',
  CANCELLED = 'CANCELLED',
}

/** History kind of each joining step. */
export const JOINING_HISTORY_KIND: Readonly<Record<JoiningEventKind, ApplicationHistoryKind>> = {
  [JoiningEventKind.SENT]: ApplicationHistoryKind.JOINING_LETTER_SENT,
  [JoiningEventKind.ACCEPTED]: ApplicationHistoryKind.JOINING_LETTER_ACCEPTED,
  [JoiningEventKind.REISSUED]: ApplicationHistoryKind.JOINING_LETTER_REISSUED,
  [JoiningEventKind.JOINED]: ApplicationHistoryKind.JOINED,
  [JoiningEventKind.CANCELLED]: ApplicationHistoryKind.JOINING_CANCELLED,
};

/** Letters that still count; a cancelled one does not block a new letter. */
export const LIVE_JOINING_STATUSES: readonly JoiningStatus[] = [
  JoiningStatus.SENT,
  JoiningStatus.ACCEPTED,
  JoiningStatus.JOINED,
];

/** Previous experience is whole years, as Add Employee takes it (digits, at most 2). */
export const JOINING_MAX_EXPERIENCE_YEARS = 99;

export const JOINING_LIMITS = {
  NOTE_MAX_LENGTH: 2000,
} as const;

/** The two letters built from an offer: the offer letter, then the appointment letter. */
export enum LetterKind {
  OFFER = 'OFFER',
  APPOINTMENT = 'APPOINTMENT',
}

export const LETTER_TITLES: Readonly<Record<LetterKind, string>> = {
  [LetterKind.OFFER]: 'Offer Letter',
  [LetterKind.APPOINTMENT]: 'Appointment Letter',
};

/** Where each kind of letter is stored and how it is named. */
export const LETTER_FILES: Readonly<
  Record<LetterKind, { storagePath: string; fileName: string; draftFileName: string }>
> = {
  [LetterKind.OFFER]: {
    storagePath: 'offer-letters',
    fileName: 'offer-letter',
    draftFileName: 'offer-letter-draft',
  },
  [LetterKind.APPOINTMENT]: {
    storagePath: 'appointment-letters',
    fileName: 'appointment-letter',
    draftFileName: 'appointment-letter-draft',
  },
};

export const JOINING_LETTER = {
  /** "EE/AL/2026/3F2A91C0", then "/R1", "/R2" for each re-issue. */
  REF_PREFIX: 'EE/AL',
  /** "EE/OL/2026/3F2A91C0/V2": one per offer version. */
  OFFER_REF_PREFIX: 'EE/OL',
  DRAFT_REF: 'DRAFT',
  MIME_TYPE: 'application/pdf',
} as const;

/** Roles a new employee gets from their designation, the same rule as Add Employee. */
export const JOINING_ROLES_BY_DESIGNATION: Readonly<Record<string, string[]>> = {
  driver: ['DRIVER'],
  site_section_incharge: ['SITE_INCHARGE'],
  operation_manager: ['OPERATION_MANAGER', 'EMPLOYEE'],
  hr: ['HR', 'EMPLOYEE'],
};

export const JOINING_DEFAULT_ROLES: readonly string[] = ['EMPLOYEE'];

/** The candidate's files that carry over to the employee record, by the employee form field. */
export const CANDIDATE_TO_EMPLOYEE_FILES: Readonly<Partial<Record<CandidateDocumentType, string>>> =
  {
    [CandidateDocumentType.PROFILE_PICTURE]: 'profilePicture',
    [CandidateDocumentType.AADHAR]: 'aadharDoc',
    [CandidateDocumentType.PAN]: 'panDoc',
    [CandidateDocumentType.ESIC]: 'esicDoc',
    [CandidateDocumentType.DRIVING_LICENSE]: 'dlDoc',
    [CandidateDocumentType.UAN]: 'uanDoc',
    [CandidateDocumentType.PASSPORT]: 'passportDoc',
    [CandidateDocumentType.DEGREE_CERTIFICATE]: 'degreeDoc',
  };

/** The accepted appointment letter is filed on the employee as their offer letter. */
export const JOINING_LETTER_EMPLOYEE_FILE = 'offerLetterDoc';

export const JOINING_ERRORS = {
  APPLICATION_NOT_FOUND: 'Application not found.',
  LETTER_RENDER: 'Could not build the letter PDF. Please try again or contact support.',
  NOT_FOUND: 'No appointment letter has been sent for this offer.',
  NO_ACCEPTED_OFFER: 'The appointment letter goes out once the candidate has accepted the offer.',
  ALREADY_SENT: 'An appointment letter has already been sent for this application.',
  NOT_SENT: 'This appointment letter is not waiting for your acceptance.',
  NOT_ACCEPTED: 'The candidate has not accepted the appointment letter yet.',
  SEND_BEFORE_JOINING_DATE: (joiningOn: string) =>
    `The appointment letter is released on the joining day (${joiningOn}) or later. Change the joining date first if the candidate joins earlier.`,
  POLICY_REQUIRED: 'Please confirm that you have read the company policies.',
  BEFORE_JOINING_DATE: (joiningOn: string) =>
    `The joining date is ${joiningOn}. Mark the joining on or after that day, or change the joining date first.`,
  ALREADY_EMPLOYEE: 'An employee with this email already exists.',
  /** Deleted users keep their email (it stays unique), so the candidate's email is still taken. */
  EMAIL_ON_DELETED_USER: (email: string) =>
    `${email} belongs to a deleted user account, so a new employee cannot use it. Change the email on that old account (or ask support to free it), then mark the joining again.`,
  OFFER_NOT_FOUND: 'Offer not found.',
} as const;

export const JOINING_RESPONSES = {
  SENT: 'Appointment letter sent to the candidate.',
  ACCEPTED: 'Appointment letter accepted. Welcome aboard!',
  JOINED: (employeeId: string) => `Joining confirmed. Employee code ${employeeId} created.`,
} as const;

export const POSTGRES_UNIQUE_VIOLATION = '23505';

/** The employment types list (module employee) the new employee's type comes from. */
export const EMPLOYEE_TYPES_CONFIG_KEY = 'employee_types';

/** A full-time offer with probation joins on probation. */
export const JOINING_PROBATION_TYPE = 'PROBATION';

export type JoiningEmployeeKind = JobEmploymentType | typeof JOINING_PROBATION_TYPE;

/**
 * The employee type a joiner gets, from the job's employment type and the offer's probation. The
 * configured list may be lower or upper case and worded differently, so each kind lists the
 * values it matches (lower case); the first one is used when the list has none of them.
 */
export const JOINING_EMPLOYEE_TYPES: Record<
  JoiningEmployeeKind,
  { aliases: readonly string[]; label: string }
> = {
  [JOINING_PROBATION_TYPE]: { aliases: ['probation'], label: 'Probation' },
  [JobEmploymentType.FULL_TIME]: { aliases: ['full_time', 'permanent'], label: 'Full-Time' },
  [JobEmploymentType.CONTRACT]: { aliases: ['contract'], label: 'Contract' },
  [JobEmploymentType.INTERNSHIP]: { aliases: ['intern', 'internship'], label: 'Intern' },
  [JobEmploymentType.APPRENTICESHIP]: {
    aliases: ['apprentice', 'apprenticeship'],
    label: 'Apprentice',
  },
};
