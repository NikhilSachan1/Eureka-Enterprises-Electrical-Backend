import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { JobEmploymentType, JOB_OPENING_DTO_ERRORS } from '../constants/job-opening.constants';

export class CreateJobOpeningDto {
  @ApiProperty({ example: 'Site Electrical Engineer' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title: string;

  @ApiPropertyOptional({ example: 'Projects' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiProperty({ example: 'Lucknow, Uttar Pradesh' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  location: string;

  @ApiProperty({ enum: JobEmploymentType, example: JobEmploymentType.FULL_TIME })
  @IsEnum(JobEmploymentType, { message: JOB_OPENING_DTO_ERRORS.INVALID_EMPLOYMENT_TYPE })
  employmentType: JobEmploymentType;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  experienceMinYears?: number;

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  experienceMaxYears?: number;

  @ApiPropertyOptional({ example: 25000, description: 'Monthly gross, lower bound' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  salaryMin?: number;

  @ApiPropertyOptional({ example: 40000, description: 'Monthly gross, upper bound' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  salaryMax?: number;

  @ApiPropertyOptional({ description: 'Show the salary range on the careers page' })
  @IsOptional()
  @IsBoolean()
  showSalary?: boolean;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  openings?: number;

  @ApiPropertyOptional({ example: 'B.Tech / Diploma in Electrical' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  qualification?: string;

  @ApiPropertyOptional({ example: ['HT/LT panels', 'AutoCAD'], type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  skills?: string[];

  @ApiProperty({ example: 'We are looking for…' })
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  responsibilities?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  requirements?: string;

  @ApiPropertyOptional({ example: '2027-01-31', description: 'Last date to apply (inclusive)' })
  @IsOptional()
  @IsDateString()
  applicationDeadline?: string;
}
