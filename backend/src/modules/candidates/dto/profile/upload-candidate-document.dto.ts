import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { CandidateDocumentType } from '../../constants/candidate-profile.constants';

export class UploadCandidateDocumentDto {
  @ApiProperty({ enum: CandidateDocumentType })
  @IsEnum(CandidateDocumentType)
  type: CandidateDocumentType;
}
