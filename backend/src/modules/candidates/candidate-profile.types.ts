import {
  CandidateDocumentGroup,
  CandidateDocumentType,
  CandidateIdNumberField,
  CandidateProfileSection,
} from './constants/candidate-profile.constants';

export interface CandidateEducation {
  degree: string;
  /** A value from the branches list. */
  branch: string | null;
  institution: string;
  passingYear: number;
  scorePercent: number;
}

export interface CandidateExperience {
  company: string;
  designation: string;
  startDate: string;
  endDate: string | null;
  isCurrent: boolean;
  responsibilities: string | null;
}

export interface CandidateDocumentView {
  id: string;
  type: CandidateDocumentType;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: Date;
}

export interface CandidateProfileCompletion {
  sections: { section: CandidateProfileSection; isDone: boolean; isOptional: boolean }[];
  percent: number;
  isComplete: boolean;
}

export interface CandidateProfileView {
  personal: {
    fatherName: string | null;
    dateOfBirth: string | null;
    gender: string | null;
    bloodGroup: string | null;
    emergencyContactNumber: string | null;
    houseNumber: string | null;
    streetName: string | null;
    landmark: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
  };
  educationExperience: {
    isFresher: boolean | null;
    education: CandidateEducation[];
    experience: CandidateExperience[];
    totalExperienceYears: number | null;
    skills: string[];
  };
  salaryNotice: {
    currentCtc: number | null;
    expectedCtc: number | null;
    noticePeriodDays: number | null;
    isServingNotice: boolean;
    lastWorkingDay: string | null;
  };
  identity: CandidateIdentityView;
  bank: CandidateBankView;
  documents: CandidateDocumentView[];
  completion: CandidateProfileCompletion;
}

export interface CandidateIdentityView {
  aadharNumber: string | null;
  panNumber: string | null;
  passportNumber: string | null;
  drivingLicenseNumber: string | null;
  esicNumber: string | null;
  uanNumber: string | null;
}

export interface CandidateBankView {
  bankName: string | null;
  accountNumber: string | null;
  ifscCode: string | null;
  accountHolderName: string | null;
}

export interface CandidateDocumentRuleView {
  type: CandidateDocumentType;
  label: string;
  hint: string;
  maxFiles: number;
  mimeTypes: string[];
  maxSizeBytes: number;
  isForFreshers: boolean;
  section: CandidateProfileSection;
  group: CandidateDocumentGroup;
  isRequired: boolean;
  numberField: CandidateIdNumberField | null;
}

export interface CandidateConfigOption {
  label: string;
  value: string;
}

export interface CandidateProfileOptions {
  degrees: CandidateConfigOption[];
  branches: CandidateConfigOption[];
  banks: CandidateConfigOption[];
  genders: CandidateConfigOption[];
  bloodGroups: CandidateConfigOption[];
  /** State name to its cities, from the geography configuration. */
  locations: Record<string, string[]>;
  noticePeriodDays: number[];
  documentRules: CandidateDocumentRuleView[];
}
