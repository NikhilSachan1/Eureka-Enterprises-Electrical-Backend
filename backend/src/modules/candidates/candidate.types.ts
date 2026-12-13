import { Request } from 'express';
import { CANDIDATE_TOKEN_TYPE } from './constants/candidate.constants';

export interface CandidateJwtPayload {
  id: string;
  email: string;
  typ: typeof CANDIDATE_TOKEN_TYPE;
}

export interface CandidateRefreshPayload {
  candidateId: string;
  tokenVersion: number;
  typ: typeof CANDIDATE_TOKEN_TYPE;
}

/** What the candidate guard puts on `request.candidate`. */
export interface CandidateFromRequest {
  id: string;
  email: string;
}

export interface CandidateProfileSummary {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export interface CandidateSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
  candidate: CandidateProfileSummary;
}

/** Signup, resend and an unverified login answer with this: the candidate must enter a code. */
export interface CandidateOtpSent {
  verificationRequired: true;
  email: string;
  message: string;
  resendAfterSeconds: number;
}

export interface CandidateMessage {
  message: string;
}

export type CandidateRequest = Request & { candidate?: CandidateFromRequest };
