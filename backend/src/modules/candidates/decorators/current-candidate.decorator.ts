import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { CandidateFromRequest, CandidateRequest } from '../candidate.types';

/** The signed-in candidate, set by CandidateAuthGuard. */
export const CurrentCandidate = createParamDecorator(
  (field: keyof CandidateFromRequest | undefined, context: ExecutionContext) => {
    const candidate = context.switchToHttp().getRequest<CandidateRequest>().candidate;
    return field ? candidate?.[field] : candidate;
  },
);
