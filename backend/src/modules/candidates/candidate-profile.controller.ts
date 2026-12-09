import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from './guards/candidate-auth.guard';
import { CurrentCandidate } from './decorators/current-candidate.decorator';
import { CandidateProfileService } from './candidate-profile.service';
import {
  CANDIDATE_DOCUMENT_FIELD_NAME,
  CANDIDATE_DOCUMENT_MAX_UPLOAD_BYTES,
  CandidateDocumentType,
} from './constants/candidate-profile.constants';
import {
  UpdateCandidateBankDto,
  UpdateCandidateEducationExperienceDto,
  UpdateCandidateIdentityDto,
  UpdateCandidatePersonalDto,
  UpdateCandidateSalaryNoticeDto,
  UploadCandidateDocumentDto,
} from './dto/profile';

/** The signed-in candidate's own profile. Every route answers with the whole profile. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Candidate Profile')
@Controller('career/profile')
export class CandidateProfileController {
  constructor(private readonly service: CandidateProfileService) {}

  @Get()
  @ApiOperation({ summary: 'The profile, its documents and how complete it is' })
  getProfile(@CurrentCandidate('id') candidateId: string) {
    return this.service.getProfile(candidateId);
  }

  @Get('options')
  @ApiOperation({ summary: 'Degrees, notice periods and document rules for the profile form' })
  getOptions() {
    return this.service.getOptions();
  }

  @Put('personal')
  @ApiOperation({ summary: 'Save personal details' })
  updatePersonal(
    @CurrentCandidate('id') candidateId: string,
    @Body() dto: UpdateCandidatePersonalDto,
  ) {
    return this.service.updatePersonal(candidateId, dto);
  }

  @Put('education-experience')
  @ApiOperation({ summary: 'Save education, work experience and skills' })
  updateEducationExperience(
    @CurrentCandidate('id') candidateId: string,
    @Body() dto: UpdateCandidateEducationExperienceDto,
  ) {
    return this.service.updateEducationExperience(candidateId, dto);
  }

  @Put('salary-notice')
  @ApiOperation({ summary: 'Save current and expected salary and notice period' })
  updateSalaryNotice(
    @CurrentCandidate('id') candidateId: string,
    @Body() dto: UpdateCandidateSalaryNoticeDto,
  ) {
    return this.service.updateSalaryNotice(candidateId, dto);
  }

  @Put('identity')
  @ApiOperation({ summary: 'Save identity numbers (Aadhaar, PAN, ...)' })
  updateIdentity(
    @CurrentCandidate('id') candidateId: string,
    @Body() dto: UpdateCandidateIdentityDto,
  ) {
    return this.service.updateIdentity(candidateId, dto);
  }

  @Put('bank')
  @ApiOperation({ summary: 'Save the salary bank account (optional part)' })
  updateBank(@CurrentCandidate('id') candidateId: string, @Body() dto: UpdateCandidateBankDto) {
    return this.service.updateBank(candidateId, dto);
  }

  @Post('documents')
  @UseInterceptors(
    FileInterceptor(CANDIDATE_DOCUMENT_FIELD_NAME, {
      limits: { fileSize: CANDIDATE_DOCUMENT_MAX_UPLOAD_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['type', CANDIDATE_DOCUMENT_FIELD_NAME],
      properties: {
        type: { type: 'string', enum: Object.values(CandidateDocumentType) },
        [CANDIDATE_DOCUMENT_FIELD_NAME]: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOperation({ summary: 'Upload a resume, salary slip or bank statement' })
  uploadDocument(
    @CurrentCandidate('id') candidateId: string,
    @Body() dto: UploadCandidateDocumentDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.uploadDocument(candidateId, dto.type, file);
  }

  @Delete('documents/:id')
  @ApiOperation({ summary: 'Delete one of my documents' })
  deleteDocument(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deleteDocument(candidateId, id);
  }

  @Get('documents/:id/url')
  @ApiOperation({ summary: 'A short-lived link to view one of my documents' })
  getDocumentUrl(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.getDocumentUrl(candidateId, id);
  }
}
