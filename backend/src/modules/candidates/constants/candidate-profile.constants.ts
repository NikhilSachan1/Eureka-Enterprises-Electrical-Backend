export enum CandidateDocumentType {
  /** Shown on the personal step, counted there, not under Documents. */
  PROFILE_PICTURE = 'PROFILE_PICTURE',
  RESUME = 'RESUME',
  SALARY_SLIP = 'SALARY_SLIP',
  BANK_STATEMENT = 'BANK_STATEMENT',
  DEGREE_CERTIFICATE = 'DEGREE_CERTIFICATE',
  AADHAR = 'AADHAR',
  PAN = 'PAN',
  PASSPORT = 'PASSPORT',
  DRIVING_LICENSE = 'DRIVING_LICENSE',
  ESIC = 'ESIC',
  UAN = 'UAN',
}

/** How the documents step groups its slots. */
export enum CandidateDocumentGroup {
  PHOTO = 'PHOTO',
  CAREER = 'CAREER',
  EDUCATION = 'EDUCATION',
  IDENTITY = 'IDENTITY',
  STATUTORY = 'STATUTORY',
}

/** Identity numbers that each go with a document; the same ones an employee gives. */
export enum CandidateIdNumberField {
  AADHAR = 'aadharNumber',
  PAN = 'panNumber',
  PASSPORT = 'passportNumber',
  DRIVING_LICENSE = 'drivingLicenseNumber',
  ESIC = 'esicNumber',
  UAN = 'uanNumber',
}

/** The parts of the profile; each is worth an equal share of the completion percent. */
export enum CandidateProfileSection {
  ACCOUNT = 'ACCOUNT',
  PERSONAL = 'PERSONAL',
  EDUCATION_EXPERIENCE = 'EDUCATION_EXPERIENCE',
  SALARY_NOTICE = 'SALARY_NOTICE',
  DOCUMENTS = 'DOCUMENTS',
  /** Optional: shown with the others, not counted in the percent or needed to apply. */
  BANK = 'BANK',
}

export const CANDIDATE_PROFILE_SECTION_ORDER: CandidateProfileSection[] = [
  CandidateProfileSection.ACCOUNT,
  CandidateProfileSection.PERSONAL,
  CandidateProfileSection.EDUCATION_EXPERIENCE,
  CandidateProfileSection.SALARY_NOTICE,
  CandidateProfileSection.DOCUMENTS,
  CandidateProfileSection.BANK,
];

export const CANDIDATE_OPTIONAL_SECTIONS: CandidateProfileSection[] = [
  CandidateProfileSection.BANK,
];

export const CANDIDATE_NOTICE_PERIOD_DAYS = [0, 15, 30, 45, 60, 90] as const;

const MB = 1024 * 1024;
const PDF = 'application/pdf';
const WORD = [
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const IMAGES = ['image/jpeg', 'image/jpg', 'image/png'];
/** A scan or a phone photo of a card or certificate. */
const SCAN = [PDF, ...IMAGES];
const SCAN_HINT = 'PDF, JPG or PNG, up to 5 MB.';

export interface CandidateDocumentRule {
  label: string;
  hint: string;
  maxFiles: number;
  mimeTypes: string[];
  maxSizeBytes: number;
  isForFreshers: boolean;
  section: CandidateProfileSection;
  group: CandidateDocumentGroup;
  /** Needed for a complete profile. An optional slot whose number is filled still needs its file. */
  isRequired: boolean;
  /** The identity number this document proves, if any. */
  numberField: CandidateIdNumberField | null;
}

/** One file of a card or certificate, as add-employee asks for. */
const idDocument = (
  label: string,
  group: CandidateDocumentGroup,
  isRequired: boolean,
  numberField: CandidateIdNumberField | null,
): CandidateDocumentRule => ({
  label,
  hint: SCAN_HINT,
  maxFiles: 1,
  mimeTypes: SCAN,
  maxSizeBytes: 5 * MB,
  isForFreshers: true,
  section: CandidateProfileSection.DOCUMENTS,
  group,
  isRequired,
  numberField,
});

/** What each document slot takes. Salary slips and bank statements are not asked of freshers. */
export const CANDIDATE_DOCUMENT_RULES: Record<CandidateDocumentType, CandidateDocumentRule> = {
  [CandidateDocumentType.PROFILE_PICTURE]: {
    label: 'Profile picture',
    hint: 'A clear, recent photo of your face. JPG or PNG, up to 5 MB.',
    maxFiles: 1,
    mimeTypes: IMAGES,
    maxSizeBytes: 5 * MB,
    isForFreshers: true,
    section: CandidateProfileSection.PERSONAL,
    group: CandidateDocumentGroup.PHOTO,
    isRequired: true,
    numberField: null,
  },
  [CandidateDocumentType.RESUME]: {
    label: 'Resume',
    hint: 'PDF or Word, up to 5 MB. A new upload replaces the old one.',
    maxFiles: 1,
    mimeTypes: [PDF, ...WORD],
    maxSizeBytes: 5 * MB,
    isForFreshers: true,
    section: CandidateProfileSection.DOCUMENTS,
    group: CandidateDocumentGroup.CAREER,
    isRequired: true,
    numberField: null,
  },
  [CandidateDocumentType.SALARY_SLIP]: {
    label: 'Salary slips',
    hint: 'Last 3 months. PDF or image, up to 5 MB each.',
    maxFiles: 3,
    mimeTypes: SCAN,
    maxSizeBytes: 5 * MB,
    isForFreshers: false,
    section: CandidateProfileSection.DOCUMENTS,
    group: CandidateDocumentGroup.CAREER,
    isRequired: true,
    numberField: null,
  },
  [CandidateDocumentType.BANK_STATEMENT]: {
    label: 'Bank statement',
    hint: 'Last 6 months, showing your salary credits. PDF, up to 10 MB.',
    maxFiles: 2,
    mimeTypes: [PDF],
    maxSizeBytes: 10 * MB,
    isForFreshers: false,
    section: CandidateProfileSection.DOCUMENTS,
    group: CandidateDocumentGroup.CAREER,
    isRequired: true,
    numberField: null,
  },
  [CandidateDocumentType.DEGREE_CERTIFICATE]: {
    ...idDocument('Degree certificate', CandidateDocumentGroup.EDUCATION, true, null),
    hint: `Your highest degree, or your latest marksheet if you are still studying. ${SCAN_HINT}`,
  },
  [CandidateDocumentType.AADHAR]: idDocument(
    'Aadhaar card',
    CandidateDocumentGroup.IDENTITY,
    true,
    CandidateIdNumberField.AADHAR,
  ),
  [CandidateDocumentType.PAN]: idDocument(
    'PAN card',
    CandidateDocumentGroup.IDENTITY,
    true,
    CandidateIdNumberField.PAN,
  ),
  [CandidateDocumentType.PASSPORT]: idDocument(
    'Passport',
    CandidateDocumentGroup.IDENTITY,
    false,
    CandidateIdNumberField.PASSPORT,
  ),
  [CandidateDocumentType.DRIVING_LICENSE]: idDocument(
    'Driving licence',
    CandidateDocumentGroup.IDENTITY,
    false,
    CandidateIdNumberField.DRIVING_LICENSE,
  ),
  [CandidateDocumentType.ESIC]: idDocument(
    'ESIC card',
    CandidateDocumentGroup.STATUTORY,
    false,
    CandidateIdNumberField.ESIC,
  ),
  [CandidateDocumentType.UAN]: idDocument(
    'UAN card',
    CandidateDocumentGroup.STATUTORY,
    false,
    CandidateIdNumberField.UAN,
  ),
};

/** Biggest file any slot takes; multer refuses anything larger before it reaches the service. */
export const CANDIDATE_DOCUMENT_MAX_UPLOAD_BYTES = 10 * MB;

export const CANDIDATE_DOCUMENT_FIELD_NAME = 'file';
export const CANDIDATE_DOCUMENT_FOLDER = 'candidate-files';

export const CANDIDATE_PROFILE_LIMITS = {
  MIN_AGE_YEARS: 18,
  MAX_AGE_YEARS: 65,
  EARLIEST_PASSING_YEAR: 1960,
  /** Students may give the year they will pass. */
  FUTURE_PASSING_YEARS: 5,
  /** Only the most recent degree and the most recent job are asked for. */
  MAX_EDUCATION: 1,
  MAX_EXPERIENCE: 1,
  /** Whole years, as add-employee's previous experience. */
  MAX_TOTAL_EXPERIENCE_YEARS: 50,
  MAX_SKILLS: 30,
  SKILL_MAX_LENGTH: 50,
  TEXT_SHORT: 100,
  TEXT_MEDIUM: 150,
  TEXT_LONG: 255,
  RESPONSIBILITIES_MAX_LENGTH: 1000,
  /** Annual CTC in rupees. */
  MAX_CTC: 100_000_000,
  PINCODE_PATTERN: /^[1-9]\d{5}$/,
} as const;

/**
 * ID numbers: only the type (digits, or letters and digits) and the length are checked,
 * never the format inside, so a real number in an unusual shape still goes through.
 */
export const CANDIDATE_ID_PATTERNS = {
  AADHAR: /^\d{12}$/,
  PAN: /^[A-Z0-9]{10}$/,
  PASSPORT: /^[A-Z0-9]{8}$/,
  /** Most licences have 15 characters once spaces and hyphens are taken out, older ones 16. */
  DRIVING_LICENSE: /^[A-Z0-9]{15,16}$/,
  ESIC: /^\d{10}$/,
  UAN: /^\d{12}$/,
  ACCOUNT_NUMBER: /^\d{9,18}$/,
  /** Only the length is checked: 11 letters or digits, in any order. */
  IFSC: /^[A-Z0-9]{11}$/,
  HOLDER_NAME: /^[A-Za-z][A-Za-z .]*$/,
} as const;

export const CANDIDATE_PROFILE_ERRORS = {
  AGE_RANGE: `Age must be between ${CANDIDATE_PROFILE_LIMITS.MIN_AGE_YEARS} and ${CANDIDATE_PROFILE_LIMITS.MAX_AGE_YEARS} years.`,
  PINCODE: 'Enter a valid 6-digit PIN code.',
  PHONE: 'Enter a valid 10-digit mobile number.',
  EMERGENCY_SAME_AS_OWN: 'The emergency contact must be someone else, not your own number.',
  INVALID_OPTION: (field: string, value: string) => `"${value}" is not a valid ${field}.`,
  INVALID_DEGREE: (degree: string) => `"${degree}" is not a degree we recognise.`,
  INVALID_BRANCH: (branch: string) => `"${branch}" is not a branch we recognise.`,
  EXPERIENCE_REQUIRED: 'Add your most recent job, or mark yourself as a fresher.',
  TOTAL_EXPERIENCE_REQUIRED: 'Enter your total years of experience.',
  FRESHER_WITH_EXPERIENCE: 'A fresher cannot have past jobs. Remove them or choose "Experienced".',
  EXPERIENCE_DATES: (company: string) =>
    `For ${company}, the end date must be on or after the start date.`,
  EXPERIENCE_END_REQUIRED: (company: string) =>
    `For ${company}, add an end date or mark it as your current job.`,
  EXPERIENCE_FUTURE: (company: string) => `For ${company}, the start date cannot be in the future.`,
  MULTIPLE_CURRENT_JOBS: 'Only one job can be marked as current.',
  CURRENT_CTC_REQUIRED: 'Enter your current CTC.',
  LAST_WORKING_DAY_REQUIRED: 'Enter your last working day, since you are serving notice.',
  NOT_FOR_FRESHERS: 'Freshers do not need to upload this document.',
  NO_FILE: 'Choose a file to upload.',
  FILE_TYPE: (label: string) => `This file type is not accepted for ${label}.`,
  FILE_SIZE: (label: string, mb: number) => `${label} must be ${mb} MB or smaller.`,
  TOO_MANY_FILES: (label: string, max: number) =>
    `You can upload up to ${max} files for ${label}. Delete one first.`,
  DOCUMENT_NOT_FOUND: 'Document not found.',
  AADHAR: 'Enter your 12-digit Aadhaar number.',
  PAN: 'A PAN has 10 letters and digits.',
  PASSPORT: 'A passport number has 8 letters and digits.',
  DRIVING_LICENSE: 'A driving licence number has 15 or 16 letters and digits.',
  ESIC: 'An ESIC number has 10 digits.',
  UAN: 'A UAN has 12 digits.',
  ACCOUNT_NUMBER: 'An account number has 9 to 18 digits.',
  IFSC: 'An IFSC has 11 letters and digits.',
  HOLDER_NAME: 'Use letters and spaces only.',
} as const;
