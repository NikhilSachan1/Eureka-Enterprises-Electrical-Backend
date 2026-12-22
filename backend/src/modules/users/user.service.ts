import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UserEntity } from './entities/user.entity';
import { UserRepository } from './user.repository';
import { UtilityService } from 'src/utils/utility/utility.service';
import {
  USERS_ERRORS,
  USER_FIELD_NAMES,
  UserStatus,
  USERS_RESPONSES,
  VALIDATION_PATTERNS,
  USER_DTO_ERRORS,
  SYSTEM_USER_ID,
  SYSTEM_USER_BLOCKED_ROLES,
  SYSTEM_USER_ERRORS,
} from './constants/user.constants';
import {
  CreateEmployeeOptions,
  EmploymentPeriod,
  EmploymentPeriodExit,
  UserMetrics,
} from './user.types';
import {
  buildCurrentPeriodQuery,
  buildEndPeriodQuery,
  buildLastExitDayQuery,
  buildOpenExitsQuery,
  buildOpenSettlementQuery,
  buildPastPeriodsQuery,
  buildRejoinExitQuery,
} from './queries/user-exit.queries';
import { RejoinEmployeeDto } from './dto/rejoin-employee.dto';
import { DataSuccessOperationType, SortOrder } from 'src/utils/utility/constants/utility.constants';
import { DataSource, EntityManager, FindOneOptions, FindOptionsWhere } from 'typeorm';
import {
  BulkDeleteUserDto,
  CreateEmployeeDto,
  CreateEmployeeWithSalaryDto,
  CreateSystemUserDto,
  GetUsersDto,
  ResendPasswordLinkDto,
  UpdateSystemUserDto,
} from './dto';
import { UserFromRequest } from '../auth/auth.types';
import { Roles } from '../roles/constants/role.constants';
import { ConfigurationService } from '../configurations/configuration.service';
import { ConfigSettingService } from '../config-settings/config-setting.service';
import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { RoleService } from '../roles/role.service';
import { UserRoleService } from '../user-roles/user-role.service';
import { FilesService } from '../common/file-upload/files.service';
import { FILE_UPLOAD_FOLDER_NAMES } from '../common/file-upload/constants/files.constants';
import { InjectDataSource } from '@nestjs/typeorm';
import { UserDocumentService } from '../user-documents/user-document.service';
import {
  USER_DOCUMENT_TYPES,
  USER_DOCUMENT_ERRORS,
} from '../user-documents/constants/user-document.constants';
import { SalaryStructureService } from '../salary-structures/salary-structure.service';
import { LeaveAccrualService } from '../leave-balances/leave-accrual.service';
import { IST_TIMEZONE } from '../leave-balances/constants/leave-ledger.constants';
import { DateTimeService } from 'src/utils/datetime';
import { Environments } from 'env-configs';
import { AUTH_REDIRECT_ROUTES } from '../auth/constants/auth.constants';
import { EmailService } from '../common/email/email.service';
import { EMAIL_SUBJECT, EMAIL_TEMPLATE } from '../common/email/constants/email.constants';
import { COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import { WhatsAppService } from '../common/whatsapp/whatsapp.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationEvents } from '../notifications/notification.events';

@Injectable()
export class UserService {
  constructor(
    private userRepository: UserRepository,
    private utilityService: UtilityService,
    private configurationService: ConfigurationService,
    private configSettingService: ConfigSettingService,
    private roleService: RoleService,
    private userRoleService: UserRoleService,
    private filesService: FilesService,
    private userDocumentService: UserDocumentService,
    @Inject(forwardRef(() => SalaryStructureService))
    private salaryStructureService: SalaryStructureService,
    private leaveAccrualService: LeaveAccrualService,
    private dateTimeService: DateTimeService,
    @InjectDataSource() private dataSource: DataSource,
    private jwtService: JwtService,
    private emailService: EmailService,
    private whatsAppService: WhatsAppService,
    private notificationService: NotificationService,
  ) {}

  private validateNotSystemUser(userId: string, operation: 'update' | 'delete' | 'archive'): void {
    if (userId === SYSTEM_USER_ID) {
      switch (operation) {
        case 'update':
          throw new BadRequestException(USERS_ERRORS.SYSTEM_USER_UPDATE_FORBIDDEN);
        case 'delete':
          throw new BadRequestException(USERS_ERRORS.SYSTEM_USER_DELETE_FORBIDDEN);
        case 'archive':
          throw new BadRequestException(USERS_ERRORS.SYSTEM_USER_ARCHIVE_FORBIDDEN);
      }
    }
  }

  async findAll(
    options: GetUsersDto,
  ): Promise<{ records: UserEntity[]; totalRecords: number; metrics: UserMetrics } | undefined> {
    try {
      if (options.role && options.role.length > 0) {
        await this.validateRolesFromDb(options.role);
      }

      const [users, metrics] = await Promise.all([
        this.userRepository.findAll(options),
        this.userRepository.getMetrics(),
      ]);
      // So the list can show Delete as blocked while an exit is running.
      const open = await this.openExitsOf(users.records.map((user) => user.id));
      return {
        ...users,
        records: users.records.map((user) => ({ ...user, hasOpenExit: open.has(user.id) })),
        metrics,
      };
    } catch (error) {
      throw error;
    }
  }

  private async validateRolesFromDb(roles: string[]): Promise<void> {
    const validRolesResult = await this.roleService.findAll({ page: 1, pageSize: 1000 });
    const validRoleNames = validRolesResult.records.map((role) => role.name.toUpperCase());

    const invalidRoles = roles.filter((role) => !validRoleNames.includes(role.toUpperCase()));

    if (invalidRoles.length > 0) {
      throw new BadRequestException(
        USER_DTO_ERRORS.INVALID_ROLE.replace('{invalidRoles}', invalidRoles.join(', ')).replace(
          '{validRoles}',
          validRoleNames.join(', '),
        ),
      );
    }
  }

  async findOne(options: FindOptionsWhere<UserEntity>) {
    try {
      const user = await this.userRepository.findOne({ where: options });
      return user;
    } catch (error) {
      throw error;
    }
  }

  async findOneOrFail(options: FindOneOptions<UserEntity>, includeDocuments = false) {
    try {
      const user = await this.userRepository.findOne(options);
      if (!user) throw new NotFoundException(USERS_ERRORS.NOT_FOUND);

      if (includeDocuments) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { password: _password, ...userWithoutPassword } = user;
        const documents = await this.getUserDocuments(user.id);

        // Fetch user roles (a user can have multiple roles)
        const userRoles = await this.userRoleService.findAll({
          where: { userId: user.id },
          relations: ['role'],
        });
        const roles = userRoles?.map((ur) => ({ name: ur.role?.name })).filter((r) => r.name) || [];

        // Fetch createdBy and updatedBy user details
        let createdByUser = null;
        let updatedByUser = null;

        if (user.createdBy) {
          const createdByData = await this.userRepository.findOne({
            where: { id: user.createdBy },
          });
          if (createdByData) {
            createdByUser = {
              id: createdByData.id,
              firstName: createdByData.firstName,
              lastName: createdByData.lastName,
              email: createdByData.email,
              employeeId: createdByData.employeeId,
            };
          }
        }

        if (user.updatedBy) {
          const updatedByData = await this.userRepository.findOne({
            where: { id: user.updatedBy },
          });
          if (updatedByData) {
            updatedByUser = {
              id: updatedByData.id,
              firstName: updatedByData.firstName,
              lastName: updatedByData.lastName,
              email: updatedByData.email,
              employeeId: updatedByData.employeeId,
            };
          }
        }

        return { ...userWithoutPassword, roles, documents, createdByUser, updatedByUser };
      }

      return user;
    } catch (error) {
      throw error;
    }
  }

  async create(
    user: Partial<UserEntity & { roleId: string; invitationId: string }>,
    entityManager?: EntityManager,
  ): Promise<UserEntity> {
    try {
      return await this.userRepository.create(user as any, entityManager);
    } catch (error) {
      throw error;
    }
  }

  async createEmployee(
    createEmployeeDto: CreateEmployeeDto | CreateEmployeeWithSalaryDto,
    files?: {
      profilePicture?: Express.Multer.File[];
      esicDoc?: Express.Multer.File[];
      aadharDoc?: Express.Multer.File[];
      panDoc?: Express.Multer.File[];
      dlDoc?: Express.Multer.File[];
      uanDoc?: Express.Multer.File[];
      passportDoc?: Express.Multer.File[];
      degreeDoc?: Express.Multer.File[];
      offerLetterDoc?: Express.Multer.File[];
      experienceLetterDoc?: Express.Multer.File[];
    },
    createdBy?: string,
    options: CreateEmployeeOptions = {},
  ) {
    const { email, roles, employeeId: providedEmployeeId } = createEmployeeDto;
    const salaryDetails = (createEmployeeDto as CreateEmployeeWithSalaryDto).salary;

    await this.validateDropdownFields(createEmployeeDto);

    const existingUser = await this.findOne({ email });
    if (existingUser) {
      throw new BadRequestException(USERS_RESPONSES.EMAIL_ALREADY_EXISTS);
    }

    // Validate employee ID format if provided
    if (providedEmployeeId) {
      if (!this.validateEmployeeIdFormat(providedEmployeeId)) {
        throw new BadRequestException(USERS_ERRORS.INVALID_EMPLOYEE_ID);
      }
      await this.validateEmployeeIdUniqueness(providedEmployeeId);
    }

    // Validate all roles exist
    const roleEntities = [];
    for (const roleName of roles) {
      const roleEntity = await this.roleService.findOne({ where: { name: roleName } });
      if (!roleEntity) {
        throw new NotFoundException(`${USERS_RESPONSES.ROLE_NOT_FOUND}: ${roleName}`);
      }
      roleEntities.push(roleEntity);
    }

    // A hired candidate keeps the password they already sign in with; no one-time password then.
    const generatedPassword = options.passwordHash
      ? null
      : this.utilityService.generateSecurePassword();
    const passwordHash =
      generatedPassword === null
        ? options.passwordHash
        : this.utilityService.createHash(generatedPassword);

    // Generate employee ID if not provided
    const employeeId = providedEmployeeId || (await this.userRepository.getNextEmployeeId());

    let uploadedFiles: Record<string, string> = {};
    if (files && Object.keys(files).length > 0) {
      uploadedFiles = await this.handleFileUploads(files, email);
    }

    // Files already stored elsewhere (a hired candidate's) are linked, never deleted on failure.
    const linkedFiles = { ...(options.existingFileKeys ?? {}), ...uploadedFiles };

    const createInTransaction = async (entityManager: EntityManager) => {
      try {
        // Only profilePicture goes to user table, other docs go to user_documents
        const userData: any = this.utilityService.convertEmptyStringsToNull({
          ...createEmployeeDto,
          employeeId,
          password: passwordHash,
          status: UserStatus.ACTIVE,
          createdBy,
          profilePicture: linkedFiles.profilePicture || null,
        });

        // Remove salary from userData as it goes to separate table
        delete userData.salary;

        if (userData.dateOfBirth) {
          userData.dateOfBirth = new Date(userData.dateOfBirth);
        }
        if (userData.dateOfJoining) {
          userData.dateOfJoining = new Date(userData.dateOfJoining);
        }

        // Set whatsappOptInAt when opting in during creation
        if (userData.whatsappOptIn === true) {
          userData.whatsappOptInAt = new Date();
        }

        delete userData.roles;

        // The company amount is stored as "none of their own", so the employee follows it.
        if (
          userData.foodAllowanceMonthly !== null &&
          userData.foodAllowanceMonthly !== undefined &&
          Number(userData.foodAllowanceMonthly) ===
            (await this.salaryStructureService.getCompanyFoodAllowance())
        ) {
          userData.foodAllowanceMonthly = null;
        }

        const user = await this.create(userData, entityManager);

        // Own food allowance: daily credits read the history, so it starts there too.
        if (userData.foodAllowanceMonthly !== null && userData.foodAllowanceMonthly !== undefined) {
          await this.salaryStructureService.setFoodAllowance(
            entityManager,
            user.id,
            Number(userData.foodAllowanceMonthly),
            createdBy,
            userData.dateOfJoining
              ? this.dateTimeService.toDateString(new Date(userData.dateOfJoining))
              : this.dateTimeService.getTodayString(IST_TIMEZONE),
          );
        }

        // Create user documents for identity docs (isUpdate = false for new employee)
        await this.createUserDocuments(user.id, linkedFiles, createdBy, entityManager, false);

        // Create user roles for all assigned roles
        for (const roleEntity of roleEntities) {
          await this.userRoleService.create(
            { userId: user.id, roleId: roleEntity.id },
            entityManager,
          );
        }

        // Create salary structure if salary details provided
        // Effective from = date of joining (or today if not provided)
        if (salaryDetails) {
          const effectiveFrom = userData.dateOfJoining
            ? new Date(userData.dateOfJoining).toISOString().split('T')[0]
            : new Date().toISOString().split('T')[0];

          await this.salaryStructureService.create(
            {
              userId: user.id,
              basic: salaryDetails.basic,
              hra: salaryDetails.hra || 0,
              conveyanceAllowance: salaryDetails.conveyanceAllowance || 0,
              medicalAllowance: salaryDetails.medicalAllowance || 0,
              specialAllowance: salaryDetails.specialAllowance || 0,
              pfApplicable: salaryDetails.pfApplicable ?? true,
              effectiveFrom,
              remarks: 'Initial salary structure',
            },
            createdBy,
            entityManager,
          );
        }

        // Joining-month leave in advance; later months are earned from attendance.
        if (userData.dateOfJoining) {
          await this.leaveAccrualService.grantJoiningAdvance(
            user.id,
            this.dateTimeService.toDateString(new Date(userData.dateOfJoining)),
            this.dateTimeService.getTodayString(IST_TIMEZONE),
            createdBy,
            entityManager,
          );
        }

        if (generatedPassword === null) {
          return {
            id: user.id,
            employeeId: user.employeeId,
            message: USERS_RESPONSES.EMPLOYEE_CREATED,
            salaryCreated: !!salaryDetails,
          };
        }

        // Send welcome email with credentials to the employee
        await this.sendWelcomeEmail({
          email,
          tempPassword: generatedPassword,
          firstName: createEmployeeDto.firstName,
          lastName: createEmployeeDto.lastName,
          employeeId: user.employeeId,
          designation: createEmployeeDto.designation,
          dateOfJoining: createEmployeeDto.dateOfJoining,
        });

        // Send WhatsApp onboarding notification (if opted in)
        const whatsappNumber =
          (createEmployeeDto as any).whatsappNumber || (createEmployeeDto as any).contactNumber;
        if ((createEmployeeDto as any).whatsappOptIn && whatsappNumber) {
          this.whatsAppService
            .sendWelcomeEmployee(
              whatsappNumber,
              {
                employeeName: `${createEmployeeDto.firstName} ${createEmployeeDto.lastName}`,
                email,
                tempPassword: generatedPassword,
                employeeId: user.employeeId,
                loginUrl: Environments.FE_BASE_URL,
              },
              { referenceId: user.id, recipientId: user.id },
            )
            .catch((err) => Logger.error(`Failed to send WhatsApp welcome to ${email}:`, err));
        }

        return {
          id: user.id,
          employeeId: user.employeeId,
          message: USERS_RESPONSES.EMPLOYEE_CREATED,
          salaryCreated: !!salaryDetails,
        };
      } catch (error) {
        Logger.error('Create employee failed:', error);
        // Cleanup uploaded files on failure
        if (Object.keys(uploadedFiles).length > 0) {
          await this.cleanupUploadedFiles(uploadedFiles);
        }
        throw error;
      }
    };

    return options.entityManager
      ? await createInTransaction(options.entityManager)
      : await this.dataSource.transaction(createInTransaction);
  }

  async findAllSystemUsers(options: GetUsersDto) {
    if (options.role && options.role.length > 0) {
      await this.validateRolesFromDb(options.role);
    }
    return await this.userRepository.findAll(options, true);
  }

  async getSystemUser(id: string) {
    const user = await this.findSystemUserOrFail(id);
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      contactNumber: user.contactNumber,
      profilePicture: user.profilePicture,
      status: user.status,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      roles: (await this.getRoleNames(id)).map((name) => ({ name })),
    };
  }

  /**
   * Same login setup as createEmployee, without the salary structure, leave credit and identity
   * documents. employeeId stays null so the EE-xxxx sequence stays for employees.
   */
  async createSystemUser(
    dto: CreateSystemUserDto,
    files: { profilePicture?: Express.Multer.File[] } | undefined,
    actor: UserFromRequest,
  ) {
    const { email, roles } = dto;

    const blockedRoles = roles.filter((role) =>
      SYSTEM_USER_BLOCKED_ROLES.includes(role.toUpperCase()),
    );
    if (blockedRoles.length > 0) {
      throw new BadRequestException(
        SYSTEM_USER_ERRORS.ROLE_NOT_ALLOWED.replace('{roles}', blockedRoles.join(', ')),
      );
    }
    this.assertCanManageRoles(roles, actor);

    // withDeleted: the email column stays unique after a soft delete.
    const existingUser = await this.userRepository.findOne({
      where: { email },
      withDeleted: true,
    });
    if (existingUser) {
      throw new BadRequestException(USERS_RESPONSES.EMAIL_ALREADY_EXISTS);
    }

    const roleEntities = [];
    for (const roleName of roles) {
      const roleEntity = await this.roleService.findOne({ where: { name: roleName } });
      if (!roleEntity) {
        throw new NotFoundException(`${USERS_RESPONSES.ROLE_NOT_FOUND}: ${roleName}`);
      }
      roleEntities.push(roleEntity);
    }

    const uploadedFiles = files?.profilePicture?.length
      ? await this.handleFileUploads(files, email)
      : {};
    const generatedPassword = this.utilityService.generateSecurePassword();

    let user: UserEntity;
    try {
      user = await this.dataSource.transaction(async (entityManager) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { roles: _roles, ...details } = dto;
        const created = await this.create(
          {
            ...this.utilityService.convertEmptyStringsToNull(details),
            password: this.utilityService.createHash(generatedPassword),
            status: UserStatus.ACTIVE,
            isSystemUser: true,
            profilePicture: uploadedFiles.profilePicture || null,
            createdBy: actor.id,
          },
          entityManager,
        );

        for (const roleEntity of roleEntities) {
          await this.userRoleService.create(
            { userId: created.id, roleId: roleEntity.id },
            entityManager,
          );
        }
        return created;
      });
    } catch (error) {
      Logger.error('Create system user failed:', error);
      await this.cleanupUploadedFiles(uploadedFiles);
      throw error;
    }

    await this.sendWelcomeEmail({
      email,
      tempPassword: generatedPassword,
      firstName: dto.firstName,
      lastName: dto.lastName,
    });

    return { id: user.id, message: USERS_RESPONSES.SYSTEM_USER_CREATED };
  }

  async updateSystemUser(
    id: string,
    dto: UpdateSystemUserDto,
    files: { profilePicture?: Express.Multer.File[] } | undefined,
    actor: UserFromRequest,
  ) {
    await this.findSystemUserOrFail(id);
    this.assertCanManageRoles(await this.getRoleNames(id), actor);

    await this.updateEmployee(id, dto, files, actor.id);
    return await this.getSystemUser(id);
  }

  async deleteSystemUser(id: string, actor: UserFromRequest) {
    await this.findSystemUserOrFail(id);
    this.assertCanManageRoles(await this.getRoleNames(id), actor);

    return await this.delete(id, actor.id);
  }

  private async findSystemUserOrFail(id: string): Promise<UserEntity> {
    // The internal bot carries the same flag but is not manageable through this API.
    const user =
      id === SYSTEM_USER_ID
        ? null
        : await this.userRepository.findOne({ where: { id, isSystemUser: true } });
    if (!user) throw new NotFoundException(SYSTEM_USER_ERRORS.NOT_FOUND);
    return user;
  }

  private async getRoleNames(userId: string): Promise<string[]> {
    const userRoles = await this.userRoleService.findAll({
      where: { userId },
      relations: ['role'],
    });
    return userRoles?.map((ur) => ur.role?.name).filter(Boolean) || [];
  }

  // Stops an Admin from minting a Super Admin, or taking one over by changing its email.
  private assertCanManageRoles(roles: string[], actor: UserFromRequest): void {
    const touchesSuperAdmin = roles.some((role) => role.toUpperCase() === Roles.SUPER_ADMIN);
    if (touchesSuperAdmin && actor.activeRole !== Roles.SUPER_ADMIN) {
      throw new ForbiddenException(SYSTEM_USER_ERRORS.SUPER_ADMIN_ONLY);
    }
  }

  private async createUserDocuments(
    userId: string,
    uploadedFiles: Record<string, string>,
    createdBy: string,
    entityManager?: EntityManager,
    isUpdate = false,
  ): Promise<void> {
    // Mapping of file field names to document types
    // Document types must exist in configurations (document_types)
    const documentMappings = [
      { key: 'aadharDoc', type: USER_DOCUMENT_TYPES.AADHAR },
      { key: 'panDoc', type: USER_DOCUMENT_TYPES.PAN },
      { key: 'esicDoc', type: USER_DOCUMENT_TYPES.ESIC },
      { key: 'dlDoc', type: USER_DOCUMENT_TYPES.DRIVING_LICENSE },
      { key: 'uanDoc', type: USER_DOCUMENT_TYPES.UAN },
      { key: 'passportDoc', type: USER_DOCUMENT_TYPES.PASSPORT },
      { key: 'degreeDoc', type: USER_DOCUMENT_TYPES.EDUCATION_CERTIFICATE },
      { key: 'offerLetterDoc', type: USER_DOCUMENT_TYPES.OFFER_LETTER },
      { key: 'experienceLetterDoc', type: USER_DOCUMENT_TYPES.EXPERIENCE_LETTER },
    ];

    for (const { key, type } of documentMappings) {
      if (uploadedFiles[key]) {
        // Validate document type against configuration
        await this.validateDocumentType(type);

        // Delete existing documents only on update (replace, not append)
        if (isUpdate) {
          await this.userDocumentService.deleteByCondition(
            { userId, documentType: type },
            createdBy,
            entityManager,
          );
        }

        // Create new document record
        await this.userDocumentService.create(
          {
            userId,
            documentType: type,
            fileKeys: [uploadedFiles[key]],
            createdBy,
          },
          entityManager,
        );
      }
    }
  }

  async update(
    identifierConditions: FindOptionsWhere<UserEntity>,
    updateData: Record<string, any>,
  ) {
    try {
      const user = await this.userRepository.findOne({
        where: identifierConditions,
      });
      if (!user) throw new NotFoundException(USERS_ERRORS.NOT_FOUND);

      this.validateNotSystemUser(user.id, 'update');

      await this.validateDropdownFields(updateData);

      const processedData: any = this.utilityService.convertEmptyStringsToNull(updateData);
      if (processedData.dateOfBirth && typeof processedData.dateOfBirth === 'string') {
        processedData.dateOfBirth = new Date(processedData.dateOfBirth);
      }
      if (processedData.dateOfJoining && typeof processedData.dateOfJoining === 'string') {
        processedData.dateOfJoining = new Date(processedData.dateOfJoining);
      }

      await this.userRepository.update(identifierConditions, processedData);
      return this.utilityService.getSuccessMessage(
        USER_FIELD_NAMES.USER,
        DataSuccessOperationType.UPDATE,
      );
    } catch (error) {
      throw error;
    }
  }

  async updateEmployee(
    id: string,
    updateData: Record<string, any>,
    files?: {
      profilePicture?: Express.Multer.File[];
      esicDoc?: Express.Multer.File[];
      aadharDoc?: Express.Multer.File[];
      panDoc?: Express.Multer.File[];
      dlDoc?: Express.Multer.File[];
      uanDoc?: Express.Multer.File[];
      passportDoc?: Express.Multer.File[];
      degreeDoc?: Express.Multer.File[];
      offerLetterDoc?: Express.Multer.File[];
      experienceLetterDoc?: Express.Multer.File[];
    },
    updatedBy?: string,
  ) {
    this.validateNotSystemUser(id, 'update');

    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
    }

    // Check if email is being updated and if it's already taken by another user
    if (updateData.email && updateData.email !== user.email) {
      const existingUserWithEmail = await this.findOne({ email: updateData.email });
      if (existingUserWithEmail && existingUserWithEmail.id !== id) {
        throw new BadRequestException(USERS_RESPONSES.EMAIL_ALREADY_EXISTS);
      }
    }

    // Validate status change
    if (updateData.status) {
      if (updateData.status === UserStatus.ARCHIVED && id === SYSTEM_USER_ID) {
        throw new BadRequestException(USERS_ERRORS.SYSTEM_USER_ARCHIVE_FORBIDDEN);
      }
      if (updateData.status === UserStatus.ARCHIVED && user.status === UserStatus.ARCHIVED) {
        throw new BadRequestException(USERS_ERRORS.USER_ALREADY_ARCHIVED);
      }
      if (updateData.status === UserStatus.ACTIVE && user.status === UserStatus.ACTIVE) {
        throw new BadRequestException(USERS_ERRORS.USER_ALREADY_ACTIVE);
      }
      if (!(await this.isLoginOnly(id))) {
        await this.assertEmployeeStatusChange(id, updateData.status);
      } else if (updateData.status === UserStatus.ARCHIVED) {
        await this.validateUserAssociations(id, 'archive');
      }
    }

    await this.validateDropdownFields(updateData);

    let uploadedFiles: Record<string, string> = {};
    if (files && Object.keys(files).length > 0) {
      uploadedFiles = await this.handleFileUploads(files, user.email);

      // Only cleanup old profile picture from user table
      if (uploadedFiles.profilePicture && user.profilePicture) {
        this.cleanupUploadedFiles({ profilePicture: user.profilePicture }).catch((err) =>
          Logger.error('Failed to cleanup old profile picture:', err),
        );
      }
    }

    const emailChanged =
      !!updateData.email &&
      String(updateData.email).trim().toLowerCase() !== (user.email ?? '').trim().toLowerCase();

    const updated = await this.dataSource.transaction(async (entityManager) => {
      // Only profilePicture goes to user table
      const processedData: any = this.utilityService.convertEmptyStringsToNull({
        ...updateData,
        profilePicture: uploadedFiles.profilePicture || undefined,
        updatedBy,
      });

      // Remove document fields from user update (they go to user_documents)
      delete processedData.aadharDoc;
      delete processedData.panDoc;
      delete processedData.esicDoc;
      delete processedData.dlDoc;

      if (processedData.dateOfBirth && typeof processedData.dateOfBirth === 'string') {
        processedData.dateOfBirth = new Date(processedData.dateOfBirth);
      }
      if (processedData.dateOfJoining && typeof processedData.dateOfJoining === 'string') {
        processedData.dateOfJoining = new Date(processedData.dateOfJoining);
      }

      // Set whatsappOptInAt when opting in
      if (processedData.whatsappOptIn === true && !user.whatsappOptIn) {
        processedData.whatsappOptInAt = new Date();
      } else if (processedData.whatsappOptIn === false) {
        processedData.whatsappOptInAt = null;
      }

      await this.userRepository.update({ id }, processedData);

      // Handle document updates - replaces old documents of the same type (isUpdate = true)
      await this.createUserDocuments(id, uploadedFiles, updatedBy, entityManager, true);

      // Return user without confidential fields (includeDocuments = true excludes password)
      return await this.findOneOrFail({ where: { id } }, true);
    });

    // After commit. Nobody is told about their own edit. An email change replaces the
    // profile-updated notice, and its email goes to the new address (the one now on the user).
    if (updatedBy && updatedBy !== id) {
      void this.notificationService.notify({
        userIds: [id],
        createdBy: updatedBy,
        email: true,
        ...(emailChanged
          ? NotificationEvents.emailChanged({ userId: id })
          : NotificationEvents.profileUpdated({ userId: id })),
      });
    }

    return updated;
  }

  /**
   * An employee leaves only through a resignation or termination: closing the full and final
   * archives them. They come back through rejoin; plain Active only lets an open draft go on
   * (archived before this rule).
   */
  private async assertEmployeeStatusChange(id: string, status: string): Promise<void> {
    if (status === UserStatus.ARCHIVED) {
      throw new BadRequestException(USERS_ERRORS.USER_ARCHIVE_VIA_EXIT);
    }
    if (status === UserStatus.ACTIVE && !(await this.hasOpenSettlement(id))) {
      throw new BadRequestException(USERS_ERRORS.USER_USE_REJOIN);
    }
  }

  /**
   * An archived employee joins again: a new joining date, the last working day cleared and the
   * exit that ended kept as history (REJOINED). Leave starts again from the new date with the
   * joining-month advance; notice and probation count from it. Salary is set by HR.
   */
  /** The latest last working day kept for the employee, across their exits and past periods. */
  private async lastExitDayOf(id: string): Promise<string | null> {
    const { query, params } = buildLastExitDayQuery(id);
    const [row] = (await this.dataSource.query(query, params)) as { lastDay: string | null }[];
    return row?.lastDay ?? null;
  }

  async rejoin(id: string, dto: RejoinEmployeeDto, actorId: string) {
    this.validateNotSystemUser(id, 'update');
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
    if (await this.isLoginOnly(id)) {
      throw new BadRequestException(USERS_ERRORS.REJOIN_NOT_EMPLOYEE);
    }
    if (user.status !== UserStatus.ARCHIVED) {
      throw new BadRequestException(USERS_ERRORS.USER_ALREADY_ACTIVE);
    }
    const { dateOfJoining } = dto;
    if (Number.isNaN(new Date(`${dateOfJoining}T00:00:00Z`).getTime())) {
      throw new BadRequestException(USERS_ERRORS.REJOIN_INVALID_DATE);
    }

    // Archived with its full and final still open: they never left, so it only goes on.
    if (await this.hasOpenSettlement(id)) {
      await this.userRepository.update({ id }, { status: UserStatus.ACTIVE, updatedBy: actorId });
      return { message: USERS_RESPONSES.ACTIVE_SETTLEMENT_OPEN };
    }

    const today = this.dateTimeService.getTodayString(IST_TIMEZONE);
    if (dateOfJoining > today) {
      throw new BadRequestException(USERS_ERRORS.REJOIN_IN_FUTURE);
    }
    const lastDay = await this.lastExitDayOf(id);
    if (lastDay && dateOfJoining <= lastDay) {
      throw new BadRequestException(USERS_ERRORS.REJOIN_BEFORE_LAST_DAY.replace('{date}', lastDay));
    }
    const joinedBefore = user.dateOfJoining
      ? this.dateTimeService.toDateString(new Date(user.dateOfJoining))
      : null;
    // No last day kept anywhere: the new start still has to come after the old one.
    if (!lastDay && joinedBefore && dateOfJoining <= joinedBefore) {
      throw new BadRequestException(
        USERS_ERRORS.REJOIN_BEFORE_OLD_JOINING.replace('{date}', joinedBefore),
      );
    }
    await this.dataSource.transaction(async (entityManager) => {
      // The period that ended stays in the history, before its exit is marked rejoined.
      const ended = buildEndPeriodQuery({
        userId: id,
        joinedOn: joinedBefore,
        leftOn: lastDay,
        rejoinedOn: dateOfJoining,
        actorId,
      });
      await entityManager.query(ended.query, ended.params);
      await entityManager.getRepository(UserEntity).update(
        { id },
        {
          status: UserStatus.ACTIVE,
          dateOfJoining: new Date(dateOfJoining),
          lastWorkingDate: null as unknown as Date,
          updatedBy: actorId,
        },
      );
      const rejoin = buildRejoinExitQuery(id, {
        kind: 'REJOINED',
        at: new Date(),
        by: actorId,
        note: USERS_RESPONSES.REJOIN_NOTE.replace('{date}', dateOfJoining),
        lastWorkingDate: null,
      });
      await entityManager.query(rejoin.query, rejoin.params);
      await this.leaveAccrualService.grantJoiningAdvance(
        id,
        dateOfJoining,
        today,
        actorId,
        entityManager,
      );
    });
    return { message: USERS_RESPONSES.REJOINED };
  }

  /**
   * Archived users can be deleted, and an active employee too: the delete still checks that
   * nothing is allocated or pending. Not while a resignation or full and final is running.
   * A non-employee account is archived first, as before.
   */
  private async assertDeletable(user: UserEntity): Promise<void> {
    if (user.status !== UserStatus.ARCHIVED && (await this.isLoginOnly(user.id))) {
      throw new BadRequestException(USERS_ERRORS.USER_NOT_ARCHIVED_TO_DELETE);
    }
    if ((await this.openExitsOf([user.id])).size) {
      throw new BadRequestException(USERS_ERRORS.USER_HAS_OPEN_EXIT_DELETE);
    }
  }

  private async openExitsOf(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const { query, params } = buildOpenExitsQuery(userIds);
    const rows = (await this.dataSource.query(query, params)) as { userId: string }[];
    return new Set(rows.map(({ userId }) => userId));
  }

  /** Every time the employee worked here, the latest first: joined, left, how, and rejoined. */
  async employmentHistory(id: string): Promise<{ periods: EmploymentPeriod[] }> {
    const current = buildCurrentPeriodQuery(id);
    const past = buildPastPeriodsQuery(id);
    const [[now], before] = (await Promise.all([
      this.dataSource.query(current.query, current.params),
      this.dataSource.query(past.query, past.params),
    ])) as [Record<string, any>[], Record<string, any>[]];
    if (!now) throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
    return {
      periods: [
        {
          joinedOn: now.joinedOn,
          leftOn: now.leftOn,
          isCurrent: now.userStatus === UserStatus.ACTIVE,
          exit: this.toPeriodExit(now),
          rejoin: null,
        },
        ...before.map((row) => ({
          joinedOn: row.joinedOn,
          leftOn: row.leftOn,
          isCurrent: false,
          exit: this.toPeriodExit(row),
          rejoin: { on: row.rejoinedOn, at: row.rejoinedAt, byName: row.rejoinedBy },
        })),
      ],
    };
  }

  private toPeriodExit(row: Record<string, any>): EmploymentPeriodExit | null {
    if (!row.resignationId) return null;
    return {
      resignationId: row.resignationId,
      type: row.exitType,
      status: row.exitStatus,
      on: row.exitOn,
      settlement: row.settlementId
        ? { id: row.settlementId, status: row.settlementStatus, closedAt: row.settlementClosedAt }
        : null,
    };
  }

  /** A non-employee (login-only) account. The flag is not loaded with the user by default. */
  private async isLoginOnly(id: string): Promise<boolean> {
    return !!(await this.userRepository.findOne({ where: { id, isSystemUser: true } }));
  }

  private async hasOpenSettlement(userId: string): Promise<boolean> {
    const { query, params } = buildOpenSettlementQuery(userId);
    return ((await this.dataSource.query(query, params)) as unknown[]).length > 0;
  }

  private async validateUserAssociations(
    userId: string,
    operation: 'delete' | 'archive',
  ): Promise<void> {
    const checks: Array<{ query: string; message: string }> = [
      {
        query: `SELECT 1 FROM asset_versions WHERE "assignedTo" = $1 AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_ASSET_ASSIGNED,
      },
      {
        query: `SELECT 1 FROM vehicle_versions WHERE "assignedTo" = $1 AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_VEHICLE_ASSIGNED,
      },
      {
        query: `SELECT 1 FROM site_allocations WHERE "userId" = $1 AND "isCurrentlyAllocated" = true AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_SITE_ALLOCATED,
      },
      {
        query: `SELECT 1 FROM leave_applications WHERE "userId" = $1 AND "approvalStatus" = 'pending' AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_PENDING_LEAVE,
      },
      {
        query: `SELECT 1 FROM expenses WHERE "userId" = $1 AND "approvalStatus" = 'pending' AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_PENDING_EXPENSES,
      },
      {
        query: `SELECT 1 FROM fuel_expenses WHERE "userId" = $1 AND "approvalStatus" = 'pending' AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_PENDING_FUEL_EXPENSES,
      },
      {
        query: `SELECT 1 FROM attendances WHERE "userId" = $1 AND "approvalStatus" = 'PENDING' AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1`,
        message: USERS_ERRORS.USER_HAS_PENDING_ATTENDANCE,
      },
    ];

    const results = await Promise.all(
      checks.map(({ query }) => this.dataSource.query(query, [userId])),
    );

    const violations = checks
      .filter((_, index) => results[index].length > 0)
      .map(({ message }) => message);

    if (violations.length > 0) {
      const errorTemplate =
        operation === 'archive'
          ? USERS_ERRORS.USER_HAS_ACTIVE_ASSOCIATIONS_ARCHIVE
          : USERS_ERRORS.USER_HAS_ACTIVE_ASSOCIATIONS;
      throw new BadRequestException(
        errorTemplate.replace('{issues}', violations.map((v, i) => `${i + 1}. ${v}`).join(' ')),
      );
    }
  }

  async delete(id: string, deletedBy: string) {
    try {
      this.validateNotSystemUser(id, 'delete');

      const user = await this.userRepository.findOne({ where: { id } });
      if (!user) {
        throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
      }

      await this.assertDeletable(user);
      await this.validateUserAssociations(id, 'delete');

      await this.userRepository.delete(id, deletedBy);
      return this.utilityService.getSuccessMessage(
        USER_FIELD_NAMES.USER,
        DataSuccessOperationType.DELETE,
      );
    } catch (error) {
      throw error;
    }
  }

  async bulkDelete(bulkDeleteDto: BulkDeleteUserDto) {
    const { userIds, deletedBy } = bulkDeleteDto;
    const result: { userId: string; message: string }[] = [];
    const errors: { userId: string; error: string }[] = [];

    for (const userId of userIds) {
      try {
        await this.validateAndDeleteUser(userId, deletedBy);
        result.push({
          userId,
          message: USERS_RESPONSES.USER_DELETE_SUCCESS,
        });
      } catch (error) {
        errors.push({
          userId,
          error: error.message,
        });
      }
    }

    return {
      message: USERS_RESPONSES.BULK_DELETE_PROCESSED.replace('{length}', userIds.length.toString())
        .replace('{success}', result.length.toString())
        .replace('{error}', errors.length.toString()),
      result,
      errors,
    };
  }

  private async validateAndDeleteUser(userId: string, deletedBy: string) {
    this.validateNotSystemUser(userId, 'delete');

    const user = await this.userRepository.findOne({ where: { id: userId } });

    if (!user) {
      throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
    }

    await this.assertDeletable(user);
    await this.validateUserAssociations(userId, 'delete');

    await this.userRepository.delete(userId, deletedBy);

    return {
      userId,
      message: USERS_RESPONSES.USER_DELETE_SUCCESS,
    };
  }

  async getUserDocuments(userId: string) {
    const documents = await this.userDocumentService.findAll({
      where: { userId },
      order: { documentType: SortOrder.ASC, createdAt: SortOrder.DESC },
    });

    // Group documents by type
    const groupedDocs: Record<string, { id: string; fileKey: string; fileName: string }[]> = {};
    for (const doc of documents) {
      if (!groupedDocs[doc.documentType]) {
        groupedDocs[doc.documentType] = [];
      }
      groupedDocs[doc.documentType].push({
        id: doc.id,
        fileKey: doc.fileKey,
        fileName: doc.fileName,
      });
    }

    return groupedDocs;
  }

  async getDropdownOptions() {
    const configKeys = [
      { key: CONFIGURATION_KEYS.GENDERS, field: 'genders' },
      { key: CONFIGURATION_KEYS.BLOOD_GROUPS, field: 'bloodGroups' },
      { key: CONFIGURATION_KEYS.EMPLOYEE_TYPES, field: 'employeeTypes' },
      { key: CONFIGURATION_KEYS.DESIGNATIONS, field: 'designations' },
      { key: CONFIGURATION_KEYS.DEGREES, field: 'degrees' },
      { key: CONFIGURATION_KEYS.BRANCHES, field: 'branches' },
      { key: CONFIGURATION_KEYS.DOCUMENT_TYPES, field: 'documentTypes' },
    ];

    const dropdownOptions: Record<string, any[]> = {};

    for (const { key, field } of configKeys) {
      try {
        const configuration = await this.configurationService.findOne({ where: { key } });
        if (configuration) {
          const configSetting = await this.configSettingService.findOne({
            where: { configId: configuration.id, isActive: true },
          });
          dropdownOptions[field] = configSetting?.value || [];
        } else {
          dropdownOptions[field] = [];
        }
      } catch (error) {
        Logger.error(`Failed to fetch config for ${key}:`, error);
        dropdownOptions[field] = [];
      }
    }

    return dropdownOptions;
  }

  async getNextEmployeeId(): Promise<{ employeeId: string }> {
    const employeeId = await this.userRepository.getNextEmployeeId();
    return { employeeId };
  }

  validateEmployeeIdFormat(employeeId: string): boolean {
    return VALIDATION_PATTERNS.EMPLOYEE_ID.test(employeeId);
  }

  async validateEmployeeIdUniqueness(employeeId: string, excludeUserId?: string): Promise<void> {
    const existingUser = await this.userRepository.findOne({ where: { employeeId } });
    if (existingUser && existingUser.id !== excludeUserId) {
      throw new BadRequestException(USERS_ERRORS.EMPLOYEE_ID_ALREADY_EXISTS);
    }
  }

  private async validateDropdownFields(data: Record<string, any>): Promise<void> {
    const fieldsToValidate = [
      { field: 'gender', configKey: CONFIGURATION_KEYS.GENDERS, label: 'Gender' },
      { field: 'bloodGroup', configKey: CONFIGURATION_KEYS.BLOOD_GROUPS, label: 'Blood Group' },
      {
        field: 'employeeType',
        configKey: CONFIGURATION_KEYS.EMPLOYEE_TYPES,
        label: 'Employee Type',
      },
      { field: 'designation', configKey: CONFIGURATION_KEYS.DESIGNATIONS, label: 'Designation' },
      { field: 'degree', configKey: CONFIGURATION_KEYS.DEGREES, label: 'Degree' },
      { field: 'branch', configKey: CONFIGURATION_KEYS.BRANCHES, label: 'Branch' },
    ];

    const errors: string[] = [];

    for (const { field, configKey, label } of fieldsToValidate) {
      const value = data[field];
      if (!value) continue;

      const validValues = await this.getValidValuesForConfig(configKey);
      if (validValues.length > 0 && !validValues.includes(value as string)) {
        errors.push(`Invalid ${label}: "${value}". Valid options: ${validValues.join(', ')}`);
      }
    }

    if (errors.length > 0) {
      throw new BadRequestException(errors.join('; '));
    }
  }

  private async getValidValuesForConfig(configKey: string): Promise<string[]> {
    try {
      const configuration = await this.configurationService.findOne({ where: { key: configKey } });
      if (!configuration) {
        Logger.warn(`Configuration not found for key: ${configKey}`);
        return [];
      }

      const configSetting = await this.configSettingService.findOne({
        where: { configId: configuration.id, isActive: true },
      });

      if (!configSetting || !configSetting.value) return [];
      return configSetting.value.map((option: { value: string }) => option.value);
    } catch (error) {
      Logger.error(`Failed to get valid values for ${configKey}:`, error);
      return [];
    }
  }

  async validateDocumentType(documentType: string): Promise<void> {
    const validTypes = await this.getValidValuesForConfig(CONFIGURATION_KEYS.DOCUMENT_TYPES);
    if (validTypes.length > 0 && !validTypes.includes(documentType)) {
      throw new BadRequestException(
        USER_DOCUMENT_ERRORS.INVALID_DOCUMENT_TYPE.replace(
          '{documentTypes}',
          validTypes.join(', '),
        ),
      );
    }
  }

  private async handleFileUploads(
    files: {
      profilePicture?: Express.Multer.File[];
      esicDoc?: Express.Multer.File[];
      aadharDoc?: Express.Multer.File[];
      panDoc?: Express.Multer.File[];
      dlDoc?: Express.Multer.File[];
      uanDoc?: Express.Multer.File[];
      passportDoc?: Express.Multer.File[];
      degreeDoc?: Express.Multer.File[];
      offerLetterDoc?: Express.Multer.File[];
      experienceLetterDoc?: Express.Multer.File[];
    },
    userEmail: string,
  ): Promise<Record<string, string>> {
    const uploadedPaths: Record<string, string> = {};
    const timestamp = Date.now();
    const sanitizedEmail = userEmail.replace(/[^a-zA-Z0-9]/g, '_');

    const fileFieldMappings = [
      { field: 'profilePicture', folder: FILE_UPLOAD_FOLDER_NAMES.PROFILE_PICTURES },
      { field: 'esicDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'aadharDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'panDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'dlDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'uanDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'passportDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'degreeDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'offerLetterDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
      { field: 'experienceLetterDoc', folder: FILE_UPLOAD_FOLDER_NAMES.EMPLOYEE_FILES },
    ];

    for (const mapping of fileFieldMappings) {
      const fileArray = files[mapping.field as keyof typeof files];
      if (fileArray && fileArray.length > 0) {
        const file = fileArray[0];
        const extension = file.originalname.split('.').pop();
        const key = `${mapping.folder}/${sanitizedEmail}/${mapping.field}_${timestamp}.${extension}`;

        try {
          await this.filesService.uploadFile(file.buffer, key, file.mimetype);
          uploadedPaths[mapping.field] = key;
          Logger.log(`Uploaded ${mapping.field} to ${key}`);
        } catch (error) {
          Logger.error(`Failed to upload ${mapping.field}:`, error);
          throw error;
        }
      }
    }

    return uploadedPaths;
  }

  private async cleanupUploadedFiles(uploadedFiles: Record<string, string>): Promise<void> {
    for (const [field, key] of Object.entries(uploadedFiles)) {
      try {
        await this.filesService.deleteFile(key);
        Logger.log(`Cleaned up ${field}: ${key}`);
      } catch (error) {
        Logger.error(`Failed to cleanup ${field}: ${key}`, error);
      }
    }
  }

  private async sendWelcomeEmail(data: {
    email: string;
    tempPassword: string;
    firstName: string;
    lastName?: string;
    employeeId?: string;
    designation?: string;
    dateOfJoining?: string;
  }): Promise<void> {
    try {
      const loginUrl = Environments.FE_BASE_URL;
      // System users have no employee id, designation or joining date to show.
      const isEmployee = !!data.employeeId;

      await this.emailService.sendMail({
        receiverEmails: data.email,
        subject: EMAIL_SUBJECT.WELCOME_EMPLOYEE,
        template: EMAIL_TEMPLATE.WELCOME_EMPLOYEE,
        emailData: {
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          tempPassword: data.tempPassword,
          employeeId: data.employeeId,
          designation: isEmployee ? data.designation || 'To be assigned' : undefined,
          dateOfJoining: isEmployee
            ? (data.dateOfJoining ? new Date(data.dateOfJoining) : new Date()).toLocaleDateString(
                'en-IN',
                { day: '2-digit', month: 'short', year: 'numeric' },
              )
            : undefined,
          loginUrl,
          companyName: COMPANY_DETAILS.NAME,
          companyLogo: COMPANY_DETAILS.LOGO_URL,
          currentYear: new Date().getFullYear(),
          referenceType: 'USER',
        },
      });

      Logger.log(`Welcome email sent to ${data.email}`);
    } catch (error) {
      // Log error but don't fail employee creation
      Logger.error(`Failed to send welcome email to ${data.email}:`, error);
    }
  }

  async resendPasswordLinks(dto: ResendPasswordLinkDto): Promise<{
    message: string;
    results: Array<{
      userId: string;
      email: string;
      firstName: string;
      lastName: string;
      resetLink: string;
      status: 'success' | 'error';
      error?: string;
    }>;
  }> {
    const results: Array<{
      userId: string;
      email: string;
      firstName: string;
      lastName: string;
      resetLink: string;
      status: 'success' | 'error';
      error?: string;
    }> = [];

    for (const userId of dto.userIds) {
      try {
        const user = await this.userRepository.findOne({ where: { id: userId } });

        if (!user) {
          results.push({
            userId,
            email: '',
            firstName: '',
            lastName: '',
            resetLink: '',
            status: 'error',
            error: USERS_ERRORS.NOT_FOUND,
          });
          continue;
        }

        if (user.status === UserStatus.ARCHIVED) {
          results.push({
            userId,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            resetLink: '',
            status: 'error',
            error: 'User is archived',
          });
          continue;
        }

        // Generate token
        const token = this.jwtService.sign(
          { email: user.email },
          { expiresIn: Environments.FORGET_PASSWORD_TOKEN_EXPIRY },
        );
        const encryptedToken = this.utilityService.encrypt(token);
        const resetPasswordLink = `${Environments.API_BASE_URL}${AUTH_REDIRECT_ROUTES.TOKEN_VALIDATION}${encryptedToken}`;

        // Send password reset email
        await this.emailService.sendMail({
          receiverEmails: [user.email],
          subject: EMAIL_SUBJECT.FORGET_PASSWORD,
          template: EMAIL_TEMPLATE.FORGET_PASSWORD,
          emailData: {
            firstName: user.firstName,
            lastName: user.lastName,
            resetPasswordLink,
            currentYear: this.utilityService.getCurrentYear(),
          },
        });

        // Send WhatsApp notification (if opted in)
        const whatsappNumber = user.whatsappNumber || user.contactNumber;
        if (user.whatsappOptIn && whatsappNumber) {
          this.whatsAppService
            .sendForgetPassword(
              whatsappNumber,
              {
                employeeName: `${user.firstName} ${user.lastName}`,
                resetLink: resetPasswordLink,
              },
              { referenceId: user.id, recipientId: user.id },
            )
            .catch((err) =>
              Logger.error(`Failed to send WhatsApp forget password to ${user.email}:`, err),
            );
        }

        results.push({
          userId,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          resetLink: resetPasswordLink,
          status: 'success',
        });

        Logger.log(`Password reset email sent to: ${user.email}`);
      } catch (error) {
        results.push({
          userId,
          email: '',
          firstName: '',
          lastName: '',
          resetLink: '',
          status: 'error',
          error: error.message || 'Unknown error',
        });
      }
    }

    return {
      message: USERS_RESPONSES.PASSWORD_LINK_RESENT,
      results,
    };
  }
}
