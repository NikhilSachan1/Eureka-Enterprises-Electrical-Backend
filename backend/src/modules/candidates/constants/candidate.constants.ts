export enum CandidateStatus {
  ACTIVE = 'ACTIVE',
  BLOCKED = 'BLOCKED',
}

/** What an emailed one-time code is for. A code only works for the purpose it was sent for. */
export enum CandidateOtpPurpose {
  VERIFY_EMAIL = 'VERIFY_EMAIL',
  RESET_PASSWORD = 'RESET_PASSWORD',
}

/** Marks a candidate token, so an employee token can never pass as one (and the reverse). */
export const CANDIDATE_TOKEN_TYPE = 'candidate';

export const CANDIDATE_AUTH_CONFIG = {
  OTP_LENGTH: 6,
  OTP_EXPIRY_MINUTES: 10,
  OTP_MAX_ATTEMPTS: 5,
  /** A new code can be sent this long after the last one. */
  OTP_RESEND_COOLDOWN_SECONDS: 60,
  /** Candidate tokens use their own secrets, derived from the employee ones. */
  ACCESS_SECRET_SUFFIX: '.candidate-access',
  REFRESH_SECRET_SUFFIX: '.candidate-refresh',
} as const;

/** TEMP: used for every code while emails are not delivered. Remove before go-live. */
export const CANDIDATE_TEMP_FIXED_OTP = '123456';

/** How an employee's mobile number may be stored, to match a candidate's 10 digits. */
export const CANDIDATE_PHONE_PREFIXES = ['', '+91', '91', '0'] as const;

export const CANDIDATE_TIME_MS = {
  SECOND: 1000,
  MINUTE: 60 * 1000,
} as const;

export const CANDIDATE_VALIDATION = {
  NAME_MAX_LENGTH: 100,
  EMAIL_MAX_LENGTH: 150,
  PASSWORD_MIN_LENGTH: 8,
  PASSWORD_MAX_LENGTH: 64,
  /** At least one letter and one digit. */
  PASSWORD_PATTERN: /^(?=.*[A-Za-z])(?=.*\d).+$/,
  /** Mobile number: exactly 10 digits, no other format check. */
  PHONE_PATTERN: /^\d{10}$/,
} as const;

export const CANDIDATE_OTP_EMAIL = {
  [CandidateOtpPurpose.VERIFY_EMAIL]: {
    subject: 'Eureka Careers - Verify your email',
    heading: 'Verify your email',
    intro: 'Use this code to verify your email and finish creating your careers account.',
  },
  [CandidateOtpPurpose.RESET_PASSWORD]: {
    subject: 'Eureka Careers - Reset your password',
    heading: 'Reset your password',
    intro: 'Use this code to set a new password for your careers account.',
  },
} as const;

export const CANDIDATE_ERRORS = {
  CURRENT_EMPLOYEE:
    'You are already part of Eureka Enterprises, so the careers portal is not for you. Talk to HR about internal roles.',
  EMAIL_ALREADY_REGISTERED: 'An account with this email already exists. Please sign in.',
  INVALID_CREDENTIALS: 'Incorrect email or password.',
  ACCOUNT_BLOCKED: 'This account has been blocked. Please contact HR.',
  ALREADY_VERIFIED: 'This email is already verified. Please sign in.',
  NO_ACTIVE_OTP: 'This code has expired. Please request a new one.',
  OTP_TOO_MANY_ATTEMPTS: 'Too many incorrect attempts. Please request a new code.',
  OTP_INCORRECT: (attemptsLeft: number) =>
    `Incorrect code. ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} left.`,
  OTP_RESEND_TOO_SOON: (seconds: number) =>
    `Please wait ${seconds} second${seconds === 1 ? '' : 's'} before asking for a new code.`,
  INVALID_SESSION: 'Your session has expired. Please sign in again.',
  NOT_FOUND: 'Candidate not found.',
  PASSWORD_PATTERN: 'Password must contain at least one letter and one number.',
  PHONE_PATTERN: 'Mobile number must be 10 digits.',
} as const;

export const CANDIDATE_MESSAGES = {
  OTP_SENT: 'We have sent a verification code to your email.',
  /** Same reply whether or not the email has an account, so emails cannot be probed. */
  RESET_OTP_SENT: 'If an account exists for this email, a reset code has been sent to it.',
  LOGGED_OUT: 'Signed out.',
} as const;
