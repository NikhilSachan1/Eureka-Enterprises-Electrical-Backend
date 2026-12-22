import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { USERS_ERRORS } from '../constants/user.constants';

/** An archived employee joins again from this day. */
export class RejoinEmployeeDto {
  @ApiProperty({ example: '2027-01-05', description: 'The new joining date' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: USERS_ERRORS.REJOIN_INVALID_DATE })
  dateOfJoining: string;
}
