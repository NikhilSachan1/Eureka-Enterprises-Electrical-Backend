import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsObject } from 'class-validator';
import { PayrollRules } from '../types/payroll-engine.types';

export class SavePayrollRulesVersionDto {
  @ApiProperty({
    description: 'Date this rules version applies from (today or later)',
    example: '2027-04-01',
  })
  @IsDateString()
  effectiveFrom: string;

  @ApiProperty({
    description: 'PF, ESIC and salary split rules (checked by the payroll rules validator)',
  })
  @IsObject()
  rules: PayrollRules;
}
