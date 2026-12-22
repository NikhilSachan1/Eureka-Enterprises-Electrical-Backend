import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { ConfigSettingRepository } from './config-setting.repository';
import { DataSource, EntityManager, FindManyOptions, FindOneOptions } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { ConfigSettingEntity } from './entities/config-setting.entity';
import { CreateConfigSettingDto, GetConfigSettingDto, UpdateConfigSettingDto } from './dto';
import { ConfigurationService } from '../configurations/configuration.service';
import { ValueTypeValidator } from './utils/value-type-validator';
import { CONFIG_SETTING_ERRORS } from './constants/config-setting.constants';
import {
  CONFIGURATION_KEYS,
  CONFIGURATION_MODULES,
} from 'src/utils/master-constants/master-constants';
import { validatePayrollRules } from '../payroll/engine/payroll-rules.validator';
import { buildRulesVersionInUseQuery } from '../payroll/queries/payroll.queries';
import { validateNoticePolicy } from '../resignations/notice-policy';
import { PAYROLL_ERRORS } from '../payroll/constants/payroll.constants';
import { UtilityService } from 'src/utils/utility/utility.service';

@Injectable()
export class ConfigSettingService {
  constructor(
    private readonly configSettingRepository: ConfigSettingRepository,
    @Inject(forwardRef(() => ConfigurationService))
    private readonly configurationService: ConfigurationService,
    private readonly utilityService: UtilityService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async create(
    createDto: CreateConfigSettingDto,
    entityManager?: EntityManager,
  ): Promise<ConfigSettingEntity> {
    const configuration = await this.validateAndGetConfiguration(createDto.configId, entityManager);
    this.assertConfigurationEditable(configuration, createDto.isSystemOperation);
    ValueTypeValidator.validate(createDto.value, configuration.valueType, configuration.key);
    this.validatePayrollRulesValue(configuration.key, createDto.value);
    this.validateNoticePolicyValue(configuration.key, createDto.value);
    return await this.performUpsert(createDto, entityManager);
  }

  async update(
    id: string,
    updateDto: UpdateConfigSettingDto,
    entityManager?: EntityManager,
  ): Promise<ConfigSettingEntity> {
    // Load the parent configuration for value-type validation, but keep the relation
    // object out of the update payload (TypeORM update() only accepts column values).
    const { configuration, ...configSetting } = await this.findOneOrFail({
      where: { id },
      relations: ['configuration'],
    });
    this.assertConfigurationEditable(configuration);

    if (updateDto.value !== undefined) {
      ValueTypeValidator.validate(updateDto.value, configuration.valueType, configuration.key);
      this.validatePayrollRulesValue(configuration.key, updateDto.value);
      this.validateNoticePolicyValue(configuration.key, updateDto.value);
    }
    await this.assertPayrollRulesVersionEditable(configuration.key, id, updateDto);

    const updateData: Partial<ConfigSettingEntity> = {
      ...updateDto,
      ...(updateDto.effectiveFrom && { effectiveFrom: new Date(updateDto.effectiveFrom) }),
      ...(updateDto.effectiveTo && { effectiveTo: new Date(updateDto.effectiveTo) }),
    };

    return await this.performUpsert({ ...configSetting, ...updateData }, entityManager, id);
  }

  async findAll(options: FindManyOptions<ConfigSettingEntity> & GetConfigSettingDto): Promise<{
    records: ConfigSettingEntity[];
    totalRecords: number;
  }> {
    return await this.configSettingRepository.findAll(options);
  }

  async findOne(options: FindOneOptions<ConfigSettingEntity>): Promise<ConfigSettingEntity | null> {
    return await this.configSettingRepository.findOne(options);
  }

  async findOneOrFail(options: FindOneOptions<ConfigSettingEntity>): Promise<ConfigSettingEntity> {
    const configSetting = await this.configSettingRepository.findOne(options);
    if (!configSetting) {
      throw new NotFoundException(CONFIG_SETTING_ERRORS.NOT_FOUND);
    }
    return configSetting;
  }

  /** Locked configurations (isEditable false) change only through their own screen or system jobs. */
  private assertConfigurationEditable(
    configuration: { isEditable: boolean },
    isSystemOperation?: boolean,
  ): void {
    if (!configuration.isEditable && !isSystemOperation) {
      throw new BadRequestException(CONFIG_SETTING_ERRORS.CONFIG_LOCKED);
    }
  }

  /** A payroll rules version must be complete and sensible before any payroll can use it. */
  private validatePayrollRulesValue(key: string, value: unknown): void {
    if (key !== CONFIGURATION_KEYS.PAYROLL_RULES) return;
    const problems = validatePayrollRules(value);
    if (problems.length) {
      throw new BadRequestException(
        PAYROLL_ERRORS.INVALID_PAYROLL_RULES.replace('{problems}', problems.join('; ')),
      );
    }
  }

  /** Offers and resignations read these numbers, so a typo must not be saved. */
  private validateNoticePolicyValue(key: string, value: unknown): void {
    if (key !== CONFIGURATION_KEYS.NOTICE_AND_PROBATION) return;
    const problems = validateNoticePolicy(value);
    if (problems.length) {
      throw new BadRequestException(
        CONFIG_SETTING_ERRORS.INVALID_NOTICE_POLICY.replace('{problems}', problems.join('; ')),
      );
    }
  }

  /**
   * A rules version that payroll was generated with stays as it was (the payslips quote it); a
   * change is a new version with its own effective date. Closing it (effectiveTo) is allowed.
   */
  private async assertPayrollRulesVersionEditable(
    key: string,
    id: string,
    updateDto: UpdateConfigSettingDto,
  ): Promise<void> {
    if (key !== CONFIGURATION_KEYS.PAYROLL_RULES) return;
    if (updateDto.value === undefined && updateDto.effectiveFrom === undefined) return;
    const { query, params } = buildRulesVersionInUseQuery(id);
    const [used] = await this.dataSource.query(query, params);
    if (used) throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_IN_USE);
  }

  private async validateAndGetConfiguration(configId: string, entityManager?: EntityManager) {
    try {
      return await this.configurationService.findOneOrFail(
        { where: { id: configId } },
        entityManager,
      );
    } catch (error) {
      throw error;
    }
  }

  private async validateLeaveConfig(createDto: CreateConfigSettingDto) {
    if (!createDto.effectiveFrom || !createDto.effectiveTo) {
      throw new BadRequestException(CONFIG_SETTING_ERRORS.EFFECTIVE_FROM_AND_TO_REQUIRED);
    }
    if (new Date(createDto.effectiveFrom) > new Date(createDto.effectiveTo)) {
      throw new BadRequestException(CONFIG_SETTING_ERRORS.EFFECTIVE_FROM_CANNOT_BE_GREATER_THAN_TO);
    }
    if (
      new Date(createDto.effectiveFrom) < new Date() ||
      new Date(createDto.effectiveTo) < new Date()
    ) {
      throw new BadRequestException(CONFIG_SETTING_ERRORS.EFFECTIVE_FROM_TO_CANNOT_BE_IN_PAST);
    }
    if (createDto.contextKey === this.utilityService.getCurrentFinancialYear()) {
      throw new BadRequestException(
        CONFIG_SETTING_ERRORS.LEAVE_CONFIG_CANNOT_BE_CREATED_UPDATED_FOR_CURRENT_FINANCIAL_YEAR,
      );
    }
  }

  private async performUpsert(
    data: any,
    entityManager?: EntityManager,
    existingId?: string,
  ): Promise<ConfigSettingEntity> {
    const queryRunner = entityManager || this.configSettingRepository['repository'].manager;
    const configuration = await this.validateAndGetConfiguration(data.configId, entityManager);
    const isCurrentFinancialYear =
      data.contextKey === this.utilityService.getCurrentFinancialYear();

    // Skip validation for system/cron operations
    if (!data.isSystemOperation) {
      switch (configuration.module) {
        case CONFIGURATION_MODULES.LEAVE:
          await this.validateLeaveConfig(data);
          break;
      }
    }

    // Determine isActive: use explicit value if provided, otherwise use FY logic
    const shouldBeActive = data.isActive !== undefined ? data.isActive : isCurrentFinancialYear;

    //TODO: (LAST TASK)Actual value check for config setting with AJV.
    return await queryRunner.transaction(async (transactionManager) => {
      // Deactivate all existing active records for this configId
      // NOTE: current financial year is not allowed to be updated (unless system operation)
      if (isCurrentFinancialYear && !data.isSystemOperation) {
        await transactionManager
          .createQueryBuilder()
          .update(ConfigSettingEntity)
          .set({ isActive: false })
          .where('configId = :configId', { configId: data.configId })
          .andWhere('deletedAt IS NULL')
          .execute();
      }

      // Create or update the record
      if (existingId) {
        await this.configSettingRepository.update(
          { id: existingId },
          { ...data, isActive: shouldBeActive },
          transactionManager,
        );
        return await this.findOneOrFail({ where: { id: existingId } });
      } else {
        return await this.configSettingRepository.create(
          { ...data, isActive: shouldBeActive },
          transactionManager,
        );
      }
    });
  }

  async delete(configId: string): Promise<boolean> {
    try {
      await this.configSettingRepository.update({ configId: configId }, { deletedAt: new Date() });
      return true;
    } catch (error) {
      throw error;
    }
  }
}
