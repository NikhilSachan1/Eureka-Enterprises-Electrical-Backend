import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsBoolean, IsUUID } from 'class-validator';

export class ChangeCompanyPolicyStatusDto {
  @ApiProperty({ description: 'Hidden policies are not shown to anyone nor put in letters' })
  @IsBoolean()
  isActive: boolean;
}

export class ReorderCompanyPoliciesDto {
  @ApiProperty({ description: 'Every policy id, in the new order', type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  ids: string[];
}
