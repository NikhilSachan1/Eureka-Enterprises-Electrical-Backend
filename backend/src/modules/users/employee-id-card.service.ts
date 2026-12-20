import { Injectable, NotFoundException } from '@nestjs/common';
import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { FilesService } from '../common/file-upload/files.service';
import { ConfigurationService } from '../configurations/configuration.service';
import { ConfigSettingService } from '../config-settings/config-setting.service';
import { USERS_ERRORS, UserStatus } from './constants/user.constants';
import { UserEntity } from './entities/user.entity';
import { UserRepository } from './user.repository';
import { EmployeeIdCard, EmployeeIdCardDetails, EmployeeIdCardPhoto } from './user.types';

/**
 * Digital ID card: the card itself (signed-in viewers) and the page its QR code opens (public).
 */
@Injectable()
export class EmployeeIdCardService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly configurationService: ConfigurationService,
    private readonly configSettingService: ConfigSettingService,
    private readonly filesService: FilesService,
  ) {}

  /**
   * Served without a login. Never add contact, address, date of birth, blood group, government ID or bank
   * fields, nor the photo's file key: the public files endpoint serves any key it is given.
   */
  async getPublicIdCard(id: string): Promise<EmployeeIdCard> {
    return await this.toPublicIdCard(await this.findEmployee(id));
  }

  /** Everything printed on the card. For the employee, or a holder of employee.id-card. */
  async getIdCard(id: string): Promise<EmployeeIdCardDetails> {
    const employee = await this.findEmployee(id);
    const card = await this.toPublicIdCard(employee);

    return {
      ...card,
      dateOfBirth: card.isActive ? this.toDateOnly(employee.dateOfBirth) : null,
      bloodGroup: card.isActive
        ? await this.getOptionLabel(CONFIGURATION_KEYS.BLOOD_GROUPS, employee.bloodGroup)
        : null,
    };
  }

  private async toPublicIdCard(employee: UserEntity): Promise<EmployeeIdCard> {
    const isActive = employee.status === UserStatus.ACTIVE;

    return {
      id: employee.id,
      name: `${employee.firstName} ${employee.lastName}`.trim(),
      employeeCode: employee.employeeId ?? null,
      isActive,
      designation: isActive
        ? await this.getOptionLabel(CONFIGURATION_KEYS.DESIGNATIONS, employee.designation)
        : null,
      dateOfJoining: isActive ? this.toDateOnly(employee.dateOfJoining) : null,
      hasPhoto: isActive && Boolean(employee.profilePicture),
    };
  }

  async getPhoto(id: string): Promise<EmployeeIdCardPhoto> {
    const employee = await this.findEmployee(id);
    if (employee.status !== UserStatus.ACTIVE || !employee.profilePicture) {
      throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
    }

    // Profile pictures can only be uploaded as JPEG or PNG.
    const isPng = employee.profilePicture.toLowerCase().endsWith('.png');
    return {
      content: await this.filesService.getFileContent(employee.profilePicture),
      contentType: isPng ? 'image/png' : 'image/jpeg',
    };
  }

  private toDateOnly(date: Date | string | null): string | null {
    return date ? new Date(date).toISOString().slice(0, 10) : null;
  }

  /** Login-only accounts are not employees, so they have no card. */
  private async findEmployee(id: string): Promise<UserEntity> {
    const employee = await this.userRepository.findOne({ where: { id, isSystemUser: false } });
    if (!employee) throw new NotFoundException(USERS_ERRORS.NOT_FOUND);
    return employee;
  }

  /** Display label of a stored configuration value; the value itself when it is not listed. */
  private async getOptionLabel(key: string, value: string | null): Promise<string | null> {
    if (!value) return null;

    const configuration = await this.configurationService.findOne({
      where: { key },
    });
    const setting = configuration
      ? await this.configSettingService.findOne({
          where: { configId: configuration.id, isActive: true },
        })
      : null;
    const options: { value: string; label: string }[] = Array.isArray(setting?.value)
      ? setting.value
      : [];

    return options.find((option) => option.value === value)?.label ?? value;
  }
}
