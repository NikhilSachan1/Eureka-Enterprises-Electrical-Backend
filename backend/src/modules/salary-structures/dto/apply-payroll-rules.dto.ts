import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';

export class ApplyPayrollRulesDto {
  @ApiProperty({
    description: 'Date the revised salary structures take effect from (today or later)',
    example: '2026-12-01',
  })
  @IsDateString()
  effectiveFrom: string;
}
