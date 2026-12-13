import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsBoolean } from 'class-validator';
import { JOINING_ERRORS } from '../constants/joining.constants';

/** Accepting an offer or appointment letter: the candidate confirms they read the company policies. */
export class AcceptLetterDto {
  @ApiProperty({ example: true, description: 'Must be true: "I have read the company policies"' })
  @IsBoolean({ message: JOINING_ERRORS.POLICY_REQUIRED })
  @Equals(true, { message: JOINING_ERRORS.POLICY_REQUIRED })
  policyAccepted: boolean;
}
