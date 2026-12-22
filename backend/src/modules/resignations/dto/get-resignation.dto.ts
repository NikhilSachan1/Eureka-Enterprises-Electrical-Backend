import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import { ExitType, ResignationStatus } from '../constants/resignation.constants';

export class GetResignationDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Search employee name or code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ResignationStatus })
  @IsOptional()
  @IsEnum(ResignationStatus)
  status?: ResignationStatus;

  @ApiPropertyOptional({ enum: ExitType })
  @IsOptional()
  @IsEnum(ExitType)
  type?: ExitType;
}
