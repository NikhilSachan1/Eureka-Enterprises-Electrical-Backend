import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { extname } from 'path';
import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { FilesService } from '../common/file-upload/files.service';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { CandidateProfileRepository } from './candidate-profile.repository';
import { CandidateRepository } from './candidate.repository';
import { CandidateProfileEntity } from './entities/candidate-profile.entity';
import { CandidateDocumentEntity } from './entities/candidate-document.entity';
import {
  CANDIDATE_DOCUMENT_FOLDER,
  CANDIDATE_DOCUMENT_RULES,
  CANDIDATE_NOTICE_PERIOD_DAYS,
  CANDIDATE_OPTIONAL_SECTIONS,
  CANDIDATE_PROFILE_ERRORS,
  CANDIDATE_PROFILE_LIMITS,
  CANDIDATE_PROFILE_SECTION_ORDER,
  CandidateDocumentRule,
  CandidateDocumentType,
  CandidateProfileSection,
} from './constants/candidate-profile.constants';
import {
  CandidateBankView,
  CandidateConfigOption,
  CandidateDocumentView,
  CandidateIdentityView,
  CandidateProfileCompletion,
  CandidateProfileOptions,
  CandidateProfileView,
} from './candidate-profile.types';
import {
  CandidateExperienceItemDto,
  UpdateCandidateBankDto,
  UpdateCandidateEducationExperienceDto,
  UpdateCandidateIdentityDto,
  UpdateCandidatePersonalDto,
  UpdateCandidateSalaryNoticeDto,
} from './dto/profile';

const BYTES_PER_MB = 1024 * 1024;
const FILE_NAME_MAX_LENGTH = 255;

/** The candidate's own profile: filled once, used for every application. */
@Injectable()
export class CandidateProfileService {
  private readonly logger = new Logger(CandidateProfileService.name);

  constructor(
    private readonly repository: CandidateProfileRepository,
    private readonly filesService: FilesService,
    private readonly jobOpeningService: JobOpeningService,
    private readonly candidateRepository: CandidateRepository,
  ) {}

  async getProfile(candidateId: string): Promise<CandidateProfileView> {
    const [profile, documents] = await Promise.all([
      this.repository.findOrNew(candidateId),
      this.repository.findDocuments(candidateId),
    ]);
    return this.toView(profile, documents);
  }

  /** How complete the profile is; applying needs 100%. */
  async getCompletion(candidateId: string): Promise<CandidateProfileCompletion> {
    return (await this.getProfile(candidateId)).completion;
  }

  async getOptions(): Promise<CandidateProfileOptions> {
    const [degrees, branches, banks, genders, bloodGroups, locations] = await Promise.all([
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.DEGREES),
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.BRANCHES),
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.BANK_NAMES),
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.GENDERS),
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.BLOOD_GROUPS),
      this.getLocations(),
    ]);
    return {
      degrees,
      branches,
      banks,
      genders,
      bloodGroups,
      locations,
      noticePeriodDays: [...CANDIDATE_NOTICE_PERIOD_DAYS],
      documentRules: Object.values(CandidateDocumentType).map((type) => ({
        type,
        ...CANDIDATE_DOCUMENT_RULES[type],
      })),
    };
  }

  async updatePersonal(
    candidateId: string,
    dto: UpdateCandidatePersonalDto,
  ): Promise<CandidateProfileView> {
    this.assertAgeInRange(dto.dateOfBirth);
    await this.assertPersonalOptionsKnown(dto);
    const candidate = await this.candidateRepository.findById(candidateId);
    if (candidate?.phone === dto.emergencyContactNumber) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.EMERGENCY_SAME_AS_OWN);
    }
    const profile = await this.repository.findOrNew(candidateId);
    Object.assign(profile, {
      fatherName: dto.fatherName,
      dateOfBirth: dto.dateOfBirth.slice(0, 10),
      gender: dto.gender,
      bloodGroup: dto.bloodGroup,
      emergencyContactNumber: dto.emergencyContactNumber,
      houseNumber: dto.houseNumber,
      streetName: dto.streetName,
      landmark: dto.landmark ?? null,
      city: dto.city,
      state: dto.state,
      pincode: dto.pincode,
    });
    await this.repository.saveProfile(profile);
    return this.getProfile(candidateId);
  }

  async updateEducationExperience(
    candidateId: string,
    dto: UpdateCandidateEducationExperienceDto,
  ): Promise<CandidateProfileView> {
    await this.assertEducationOptionsKnown(dto.education);
    const experience = dto.experience ?? [];
    this.assertExperienceValid(dto.isFresher, experience);
    if (!dto.isFresher && dto.totalExperienceYears == null) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.TOTAL_EXPERIENCE_REQUIRED);
    }

    const profile = await this.repository.findOrNew(candidateId);
    profile.isFresher = dto.isFresher;
    profile.education = dto.education.map((item) => ({
      degree: item.degree,
      branch: item.branch,
      institution: item.institution,
      passingYear: item.passingYear,
      scorePercent: item.scorePercent,
    }));
    profile.experience = experience.map((item) => ({
      company: item.company,
      designation: item.designation,
      startDate: item.startDate.slice(0, 10),
      endDate: item.isCurrent ? null : item.endDate?.slice(0, 10) ?? null,
      isCurrent: item.isCurrent,
      responsibilities: item.responsibilities ?? null,
    }));
    profile.totalExperienceYears = dto.isFresher ? null : dto.totalExperienceYears ?? null;
    profile.skills = dto.skills;
    // A fresher has no current salary or notice to serve.
    if (dto.isFresher) {
      profile.currentCtc = null;
      profile.isServingNotice = false;
      profile.lastWorkingDay = null;
    }
    await this.repository.saveProfile(profile);
    return this.getProfile(candidateId);
  }

  async updateSalaryNotice(
    candidateId: string,
    dto: UpdateCandidateSalaryNoticeDto,
  ): Promise<CandidateProfileView> {
    const profile = await this.repository.findOrNew(candidateId);
    const isFresher = profile.isFresher === true;
    if (!isFresher && dto.currentCtc == null) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.CURRENT_CTC_REQUIRED);
    }
    const lastWorkingDay = dto.lastWorkingDay?.slice(0, 10) ?? null;
    const isServingNotice = !isFresher && dto.isServingNotice;
    if (isServingNotice && !lastWorkingDay) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.LAST_WORKING_DAY_REQUIRED);
    }
    Object.assign(profile, {
      currentCtc: isFresher ? null : String(dto.currentCtc),
      expectedCtc: String(dto.expectedCtc),
      noticePeriodDays: dto.noticePeriodDays,
      isServingNotice,
      lastWorkingDay: isServingNotice ? lastWorkingDay : null,
    });
    await this.repository.saveProfile(profile);
    return this.getProfile(candidateId);
  }

  async updateIdentity(
    candidateId: string,
    dto: UpdateCandidateIdentityDto,
  ): Promise<CandidateProfileView> {
    const profile = await this.repository.findOrNew(candidateId);
    Object.assign(profile, {
      aadharNumber: dto.aadharNumber,
      panNumber: dto.panNumber,
      passportNumber: dto.passportNumber ?? null,
      drivingLicenseNumber: dto.drivingLicenseNumber ?? null,
      esicNumber: dto.esicNumber ?? null,
      uanNumber: dto.uanNumber ?? null,
    });
    await this.repository.saveProfile(profile);
    return this.getProfile(candidateId);
  }

  /** The salary account; optional, so it does not count towards completion. */
  async updateBank(
    candidateId: string,
    dto: UpdateCandidateBankDto,
  ): Promise<CandidateProfileView> {
    const banks = await this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.BANK_NAMES);
    if (banks.length && !banks.some((option) => option.value === dto.bankName)) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.INVALID_OPTION('bank', dto.bankName));
    }
    const profile = await this.repository.findOrNew(candidateId);
    Object.assign(profile, {
      bankName: dto.bankName,
      accountNumber: dto.accountNumber,
      ifscCode: dto.ifscCode,
      accountHolderName: dto.accountHolderName,
    });
    await this.repository.saveProfile(profile);
    return this.getProfile(candidateId);
  }

  async uploadDocument(
    candidateId: string,
    type: CandidateDocumentType,
    file: Express.Multer.File | undefined,
  ): Promise<CandidateProfileView> {
    const rule = CANDIDATE_DOCUMENT_RULES[type];
    if (!file) throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.NO_FILE);
    if (!rule.mimeTypes.includes(file.mimetype)) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.FILE_TYPE(rule.label));
    }
    if (file.size > rule.maxSizeBytes) {
      throw new BadRequestException(
        CANDIDATE_PROFILE_ERRORS.FILE_SIZE(rule.label, rule.maxSizeBytes / BYTES_PER_MB),
      );
    }

    const profile = await this.repository.findOrNew(candidateId);
    if (!rule.isForFreshers && profile.isFresher === true) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.NOT_FOR_FRESHERS);
    }

    // A slot that holds one file (the resume) is replaced; others fill up to their limit.
    const existing = (await this.repository.findDocuments(candidateId)).filter(
      (document) => document.type === type,
    );
    const replaced = rule.maxFiles === 1 ? existing : [];
    if (rule.maxFiles > 1 && existing.length >= rule.maxFiles) {
      throw new BadRequestException(
        CANDIDATE_PROFILE_ERRORS.TOO_MANY_FILES(rule.label, rule.maxFiles),
      );
    }

    const key = `${CANDIDATE_DOCUMENT_FOLDER}/${candidateId}/${randomUUID()}${extname(
      file.originalname,
    ).toLowerCase()}`;
    await this.filesService.uploadFile(file.buffer, key, file.mimetype);
    await this.repository.createDocument({
      candidateId,
      type,
      fileKey: key,
      fileName: file.originalname.slice(0, FILE_NAME_MAX_LENGTH),
      mimeType: file.mimetype,
      sizeBytes: file.size,
    });
    for (const document of replaced) await this.removeDocument(document);

    return this.getProfile(candidateId);
  }

  async deleteDocument(candidateId: string, documentId: string): Promise<CandidateProfileView> {
    await this.removeDocument(await this.findOwnDocument(candidateId, documentId));
    return this.getProfile(candidateId);
  }

  /** A short-lived link to the candidate's own file. */
  async getDocumentUrl(candidateId: string, documentId: string): Promise<{ url: string }> {
    const document = await this.findOwnDocument(candidateId, documentId);
    const { url } = await this.filesService.getDownloadFileUrl(document.fileKey);
    return { url };
  }

  private async findOwnDocument(
    candidateId: string,
    documentId: string,
  ): Promise<CandidateDocumentEntity> {
    const document = await this.repository.findDocument(candidateId, documentId);
    if (!document) throw new NotFoundException(CANDIDATE_PROFILE_ERRORS.DOCUMENT_NOT_FOUND);
    return document;
  }

  private async removeDocument(document: CandidateDocumentEntity): Promise<void> {
    if (await this.repository.isDocumentInApplication(document.id)) {
      // HR still needs the file the candidate applied with; only the candidate stops seeing it.
      await this.repository.softRemoveDocument(document);
      return;
    }
    await this.repository.removeDocument(document);
    try {
      await this.filesService.deleteFile(document.fileKey);
    } catch (error) {
      // The row is gone, so the file is unreachable; a leftover object is only storage.
      this.logger.warn(`Could not delete candidate file ${document.fileKey}: ${error}`);
    }
  }

  private assertAgeInRange(dateOfBirth: string) {
    const birth = new Date(dateOfBirth);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const hadBirthday =
      today.getMonth() > birth.getMonth() ||
      (today.getMonth() === birth.getMonth() && today.getDate() >= birth.getDate());
    if (!hadBirthday) age -= 1;
    if (
      age < CANDIDATE_PROFILE_LIMITS.MIN_AGE_YEARS ||
      age > CANDIDATE_PROFILE_LIMITS.MAX_AGE_YEARS
    ) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.AGE_RANGE);
    }
  }

  /** Gender and blood group from their lists, state from geography; skipped when a list is not set up. */
  private async assertPersonalOptionsKnown(dto: UpdateCandidatePersonalDto) {
    const [genders, bloodGroups, locations] = await Promise.all([
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.GENDERS),
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.BLOOD_GROUPS),
      this.getLocations(),
    ]);
    const isListed = (options: CandidateConfigOption[], value: string) =>
      !options.length || options.some((option) => option.value === value);
    const states = Object.keys(locations);
    const checks: [string, string, boolean][] = [
      ['gender', dto.gender, isListed(genders, dto.gender)],
      ['blood group', dto.bloodGroup, isListed(bloodGroups, dto.bloodGroup)],
      ['state', dto.state, !states.length || states.includes(dto.state)],
    ];
    const failed = checks.find(([, , ok]) => !ok);
    if (failed) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.INVALID_OPTION(failed[0], failed[1]));
    }
  }

  private async getLocations(): Promise<Record<string, string[]>> {
    const value = await this.jobOpeningService.getConfigValue(CONFIGURATION_KEYS.LOCATION);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, string[]>)
      : {};
  }

  /** Degree and branch from their lists; a list that is not set up is not checked. */
  private async assertEducationOptionsKnown(education: { degree: string; branch: string }[]) {
    const [degrees, branches] = await Promise.all([
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.DEGREES),
      this.jobOpeningService.getConfigOptions(CONFIGURATION_KEYS.BRANCHES),
    ]);
    const isUnknown = (options: CandidateConfigOption[], value: string) =>
      options.length > 0 && !options.some((option) => option.value === value);
    for (const item of education) {
      if (isUnknown(degrees, item.degree)) {
        throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.INVALID_DEGREE(item.degree));
      }
      if (isUnknown(branches, item.branch)) {
        throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.INVALID_BRANCH(item.branch));
      }
    }
  }

  private assertExperienceValid(isFresher: boolean, experience: CandidateExperienceItemDto[]) {
    if (isFresher && experience.length) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.FRESHER_WITH_EXPERIENCE);
    }
    if (!isFresher && !experience.length) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.EXPERIENCE_REQUIRED);
    }
    if (experience.filter((item) => item.isCurrent).length > 1) {
      throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.MULTIPLE_CURRENT_JOBS);
    }
    const today = new Date().toISOString().slice(0, 10);
    for (const item of experience) {
      const start = item.startDate.slice(0, 10);
      if (start > today) {
        throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.EXPERIENCE_FUTURE(item.company));
      }
      if (item.isCurrent) continue;
      if (!item.endDate) {
        throw new BadRequestException(
          CANDIDATE_PROFILE_ERRORS.EXPERIENCE_END_REQUIRED(item.company),
        );
      }
      if (item.endDate.slice(0, 10) < start) {
        throw new BadRequestException(CANDIDATE_PROFILE_ERRORS.EXPERIENCE_DATES(item.company));
      }
    }
  }

  private toView(
    profile: CandidateProfileEntity,
    documents: CandidateDocumentEntity[],
  ): CandidateProfileView {
    const toNumber = (value: string | null) => (value == null ? null : Number(value));
    return {
      personal: {
        fatherName: profile.fatherName ?? null,
        dateOfBirth: profile.dateOfBirth ?? null,
        gender: profile.gender ?? null,
        bloodGroup: profile.bloodGroup ?? null,
        emergencyContactNumber: profile.emergencyContactNumber ?? null,
        houseNumber: profile.houseNumber ?? null,
        streetName: profile.streetName ?? null,
        landmark: profile.landmark ?? null,
        city: profile.city ?? null,
        state: profile.state ?? null,
        pincode: profile.pincode ?? null,
      },
      educationExperience: {
        isFresher: profile.isFresher ?? null,
        education: profile.education ?? [],
        experience: profile.experience ?? [],
        totalExperienceYears: profile.totalExperienceYears ?? null,
        skills: profile.skills ?? [],
      },
      salaryNotice: {
        currentCtc: toNumber(profile.currentCtc ?? null),
        expectedCtc: toNumber(profile.expectedCtc ?? null),
        noticePeriodDays: profile.noticePeriodDays ?? null,
        isServingNotice: profile.isServingNotice ?? false,
        lastWorkingDay: profile.lastWorkingDay ?? null,
      },
      identity: this.toIdentityView(profile),
      bank: this.toBankView(profile),
      documents: documents.map((document) => this.toDocumentView(document)),
      completion: this.computeCompletion(profile, documents),
    };
  }

  private toIdentityView(profile: CandidateProfileEntity): CandidateIdentityView {
    return {
      aadharNumber: profile.aadharNumber ?? null,
      panNumber: profile.panNumber ?? null,
      passportNumber: profile.passportNumber ?? null,
      drivingLicenseNumber: profile.drivingLicenseNumber ?? null,
      esicNumber: profile.esicNumber ?? null,
      uanNumber: profile.uanNumber ?? null,
    };
  }

  private toBankView(profile: CandidateProfileEntity): CandidateBankView {
    return {
      bankName: profile.bankName ?? null,
      accountNumber: profile.accountNumber ?? null,
      ifscCode: profile.ifscCode ?? null,
      accountHolderName: profile.accountHolderName ?? null,
    };
  }

  private toDocumentView(document: CandidateDocumentEntity): CandidateDocumentView {
    return {
      id: document.id,
      type: document.type,
      fileName: document.fileName,
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      uploadedAt: document.createdAt,
    };
  }

  private computeCompletion(
    profile: CandidateProfileEntity,
    documents: CandidateDocumentEntity[],
  ): CandidateProfileCompletion {
    const isFresher = profile.isFresher === true;
    const hasDocument = (type: CandidateDocumentType) =>
      documents.some((document) => document.type === type);

    const done: Record<CandidateProfileSection, boolean> = {
      [CandidateProfileSection.ACCOUNT]: true,
      [CandidateProfileSection.PERSONAL]:
        Boolean(
          profile.fatherName &&
            profile.dateOfBirth &&
            profile.gender &&
            profile.bloodGroup &&
            profile.emergencyContactNumber &&
            profile.houseNumber &&
            profile.streetName &&
            profile.city &&
            profile.state &&
            profile.pincode,
        ) && hasDocument(CandidateDocumentType.PROFILE_PICTURE),
      [CandidateProfileSection.EDUCATION_EXPERIENCE]:
        profile.isFresher != null &&
        (profile.education ?? []).some((item) => Boolean(item.branch)) &&
        (profile.skills ?? []).length > 0 &&
        (isFresher ||
          ((profile.experience ?? []).length > 0 && profile.totalExperienceYears != null)),
      [CandidateProfileSection.SALARY_NOTICE]:
        profile.expectedCtc != null &&
        profile.noticePeriodDays != null &&
        (isFresher || profile.currentCtc != null) &&
        (!profile.isServingNotice || Boolean(profile.lastWorkingDay)),
      [CandidateProfileSection.DOCUMENTS]:
        Boolean(profile.aadharNumber && profile.panNumber) &&
        Object.values(CandidateDocumentType).every((type) =>
          this.isDocumentSlotDone(CANDIDATE_DOCUMENT_RULES[type], profile, hasDocument(type)),
        ),
      [CandidateProfileSection.BANK]: Boolean(
        profile.bankName && profile.accountNumber && profile.ifscCode && profile.accountHolderName,
      ),
    };

    const sections = CANDIDATE_PROFILE_SECTION_ORDER.map((section) => ({
      section,
      isDone: done[section],
      isOptional: CANDIDATE_OPTIONAL_SECTIONS.includes(section),
    }));
    // Optional parts are shown but never hold back the percent or applying.
    const required = sections.filter((item) => !item.isOptional);
    const doneCount = required.filter((item) => item.isDone).length;
    return {
      sections,
      percent: Math.round((doneCount / required.length) * 100),
      isComplete: doneCount === required.length,
    };
  }

  /**
   * A required slot needs its file. An optional slot with an identity number needs the
   * file too, and a file needs its number, the way add-employee pairs them.
   */
  private isDocumentSlotDone(
    rule: CandidateDocumentRule,
    profile: CandidateProfileEntity,
    hasFile: boolean,
  ): boolean {
    if (rule.section !== CandidateProfileSection.DOCUMENTS) return true;
    if (profile.isFresher === true && !rule.isForFreshers) return true;
    const hasNumber = rule.numberField ? Boolean(profile[rule.numberField]) : false;
    if (rule.isRequired) return hasFile && (!rule.numberField || hasNumber);
    return rule.numberField ? hasFile === hasNumber : true;
  }
}
