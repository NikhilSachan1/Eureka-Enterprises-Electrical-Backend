import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CreateVehicleDto,
  UpdateVehicleDto,
  VehicleActionDto,
  VehicleQueryDto,
  BulkDeleteVehicleDto,
} from './dto';
import { VehicleMastersRepository } from './vehicle-masters.repository';
import { VehicleMasterEntity } from './entities/vehicle-master.entity';
import {
  DataSource,
  EntityManager,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
} from 'typeorm';
import {
  VEHICLE_MASTERS_ERRORS,
  VEHICLE_MASTERS_SUCCESS_MESSAGES,
  VehicleMasterEntityFields,
  VehicleEventTypes,
  VehicleStatus,
  VehicleFileTypes,
  DocumentStatus,
  ServiceDueStatus,
  DEFAULT_EXPIRING_SOON_DAYS,
} from './constants/vehicle-masters.constants';
import { Roles } from '../roles/constants/role.constants';
import { UtilityService } from 'src/utils/utility/utility.service';
import { DataSuccessOperationType } from 'src/utils/utility/constants/utility.constants';
import { InjectDataSource } from '@nestjs/typeorm';
import { VehicleFilesService } from '../vehicle-files/vehicle-files.service';
import { VehicleEventsService } from '../vehicle-events/vehicle-events.service';
import { VehicleVersionsService } from '../vehicle-versions/vehicle-versions.service';
import { ConfigurationService } from '../configurations/configuration.service';
import {
  CONFIGURATION_KEYS,
  CONFIGURATION_MODULES,
} from 'src/utils/master-constants/master-constants';
import { getVehicleQuery, getVehicleStatsQuery } from './queries/get-vehicle.query';
import { UserService } from '../users/user.service';
import { UserStatus } from '../users/constants/user.constants';

const DEFAULT_SERVICE_INTERVAL_KM = 10000;
const DEFAULT_SERVICE_WARNING_KM = 1000;

@Injectable()
export class VehicleMastersService {
  constructor(
    private readonly vehicleMastersRepository: VehicleMastersRepository,
    private readonly vehicleFilesService: VehicleFilesService,
    private readonly vehicleEventsService: VehicleEventsService,
    private readonly vehicleVersionsService: VehicleVersionsService,
    private readonly configurationService: ConfigurationService,
    private readonly utilityService: UtilityService,
    private readonly userService: UserService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  private async validateAssignedUser(assignedTo: string | undefined): Promise<void> {
    if (assignedTo) {
      await this.userService.findOneOrFail({
        where: { id: assignedTo, status: UserStatus.ACTIVE },
      });
    }
  }

  private async getServiceIntervalKm(): Promise<number> {
    try {
      const config = await this.configurationService.findOne({
        where: {
          key: CONFIGURATION_KEYS.VEHICLE_SERVICE_INTERVAL_KM,
          module: CONFIGURATION_MODULES.VEHICLE,
        },
        relations: ['configSettings'],
      });

      if (config?.configSettings?.length > 0) {
        const activeSetting = config.configSettings.find((s) => s.isActive);
        if (activeSetting?.value) {
          return parseInt(activeSetting.value, 10);
        }
      }
    } catch (error) {
      Logger.error('Error fetching service interval km:', error.message);
    }
    return DEFAULT_SERVICE_INTERVAL_KM;
  }

  private async getServiceWarningKm(): Promise<number> {
    try {
      const config = await this.configurationService.findOne({
        where: {
          key: CONFIGURATION_KEYS.VEHICLE_SERVICE_WARNING_KM,
          module: CONFIGURATION_MODULES.VEHICLE,
        },
        relations: ['configSettings'],
      });

      if (config?.configSettings?.length > 0) {
        const activeSetting = config.configSettings.find((s) => s.isActive);
        if (activeSetting?.value) {
          return parseInt(activeSetting.value, 10);
        }
      }
    } catch (error) {
      Logger.error('Error fetching service warning km:', error.message);
    }
    return DEFAULT_SERVICE_WARNING_KM;
  }

  getServiceDueStatus(
    lastServiceKm: number | null,
    currentOdometerKm: number | null,
    serviceIntervalKm: number,
    warningThresholdKm: number,
  ): {
    serviceDueStatus: ServiceDueStatus;
    nextServiceDueKm: number | null;
    kmToNextService: number | null;
    kmSinceLastService: number | null;
  } {
    if (!lastServiceKm) {
      return {
        serviceDueStatus: ServiceDueStatus.OK,
        nextServiceDueKm: null,
        kmToNextService: null,
        kmSinceLastService: null,
      };
    }

    const nextServiceDueKm = lastServiceKm + serviceIntervalKm;
    const kmSinceLastService = currentOdometerKm ? currentOdometerKm - lastServiceKm : null;
    const kmToNextService = currentOdometerKm ? nextServiceDueKm - currentOdometerKm : null;

    let serviceDueStatus: ServiceDueStatus = ServiceDueStatus.OK;
    if (currentOdometerKm && kmToNextService !== null) {
      if (kmToNextService <= 0) {
        serviceDueStatus = ServiceDueStatus.OVERDUE;
      } else if (kmToNextService <= warningThresholdKm) {
        serviceDueStatus = ServiceDueStatus.DUE_SOON;
      }
    }

    return {
      serviceDueStatus,
      nextServiceDueKm,
      kmToNextService,
      kmSinceLastService,
    };
  }

  getDocumentStatus(
    startDate: Date | string | null | undefined,
    endDate: Date | string | null | undefined,
    expiringSoonDays: number = DEFAULT_EXPIRING_SOON_DAYS,
  ): DocumentStatus {
    if (!endDate) {
      return DocumentStatus.NOT_APPLICABLE;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const end = new Date(endDate);
    end.setHours(0, 0, 0, 0);

    if (end < today) {
      return DocumentStatus.EXPIRED;
    }

    const expiringSoonDate = new Date(today);
    expiringSoonDate.setDate(expiringSoonDate.getDate() + expiringSoonDays);

    if (end <= expiringSoonDate) {
      return DocumentStatus.EXPIRING_SOON;
    }

    return DocumentStatus.ACTIVE;
  }

  private validateDates(dto: CreateVehicleDto | UpdateVehicleDto): void {
    const dateRanges = [
      { start: dto.insuranceStartDate, end: dto.insuranceEndDate, name: 'Insurance' },
      { start: dto.pucStartDate, end: dto.pucEndDate, name: 'PUC' },
      { start: dto.fitnessStartDate, end: dto.fitnessEndDate, name: 'Fitness' },
    ];

    for (const range of dateRanges) {
      if (range.start && range.end) {
        const start = new Date(range.start);
        const end = new Date(range.end);
        if (end < start) {
          throw new BadRequestException(
            `${range.name}: ${VEHICLE_MASTERS_ERRORS.INVALID_DATE_RANGE}`,
          );
        }
      }
    }
  }

  async create(createVehicleDto: CreateVehicleDto & { createdBy: string }, vehicleFiles: string[]) {
    try {
      const { registrationNo, createdBy, assignedTo } = createVehicleDto;

      // Validate dates
      this.validateDates(createVehicleDto);

      await this.validateAssignedUser(assignedTo);

      const vehicle = await this.findOne({ where: { registrationNo } });
      if (vehicle) {
        throw new ConflictException(VEHICLE_MASTERS_ERRORS.VEHICLE_ALREADY_EXISTS);
      }

      return await this.dataSource.transaction(async (entityManager) => {
        // Exclude vehicleFiles from DTO to prevent conflict with entity relation
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { vehicleFiles: _, ...vehicleData } = createVehicleDto;

        const vehicleMaster = await this.vehicleMastersRepository.create(
          { registrationNo, createdBy },
          entityManager,
        );

        // Create initial version
        const initialVersion = await this.vehicleVersionsService.create(
          {
            vehicleMasterId: vehicleMaster.id,
            registrationNo: registrationNo,
            brand: createVehicleDto.brand,
            model: createVehicleDto.model,
            mileage: createVehicleDto.mileage,
            fuelType: createVehicleDto.fuelType,
            purchaseDate: createVehicleDto.purchaseDate,
            dealerName: createVehicleDto.dealerName,
            insuranceStartDate: createVehicleDto.insuranceStartDate,
            insuranceEndDate: createVehicleDto.insuranceEndDate,
            pucStartDate: createVehicleDto.pucStartDate,
            pucEndDate: createVehicleDto.pucEndDate,
            fitnessStartDate: createVehicleDto.fitnessStartDate,
            fitnessEndDate: createVehicleDto.fitnessEndDate,
            status: createVehicleDto.status || VehicleStatus.AVAILABLE,
            assignedTo: createVehicleDto.assignedTo,
            remarks: createVehicleDto.remarks,
            additionalData: createVehicleDto.additionalData,
            lastServiceKm: createVehicleDto.lastServiceKm ?? 0,
            lastServiceDate: createVehicleDto.lastServiceDate,
            createdBy,
          },
          entityManager,
        );

        const vehicleAddedEvent = await this.vehicleEventsService.create(
          {
            vehicleMasterId: vehicleMaster.id,
            eventType: VehicleEventTypes.VEHICLE_ADDED,
            createdBy,
          },
          entityManager,
        );

        await this.vehicleEventsService.create(
          {
            vehicleMasterId: vehicleMaster.id,
            eventType: VehicleEventTypes.AVAILABLE,
            createdBy,
          },
          entityManager,
        );

        // Create vehicle files if provided - linked to initial version
        if (vehicleFiles && vehicleFiles.length > 0) {
          await this.vehicleFilesService.create(
            {
              vehicleMasterId: vehicleMaster.id,
              vehicleVersionId: initialVersion.id,
              fileType: VehicleFileTypes.VEHICLE_IMAGE,
              fileKeys: vehicleFiles,
              vehicleEventsId: vehicleAddedEvent.id,
              createdBy,
            },
            entityManager,
          );
        }

        return this.utilityService.getSuccessMessage(
          VehicleMasterEntityFields.VEHICLE,
          DataSuccessOperationType.CREATE,
        );
      });
    } catch (error) {
      throw error;
    }
  }

  async action(
    vehicleActionDto: VehicleActionDto & { fromUserId: string; activeRole?: string },
    vehicleFiles: string[],
    createdBy: string,
  ) {
    try {
      return await this.vehicleEventsService.action(
        { ...vehicleActionDto, vehicleMasterId: vehicleActionDto.vehicleId },
        vehicleFiles,
        createdBy,
      );
    } catch (error) {
      throw error;
    }
  }

  async findOne(findOptions: FindOneOptions<VehicleMasterEntity>) {
    try {
      return await this.vehicleMastersRepository.findOne(findOptions);
    } catch (error) {
      throw error;
    }
  }

  async findAllRaw(findOptions: FindManyOptions<VehicleMasterEntity>) {
    try {
      return await this.vehicleMastersRepository.find(findOptions);
    } catch (error) {
      throw error;
    }
  }

  async updateMaster(
    identifierConditions: FindOptionsWhere<VehicleMasterEntity>,
    updateData: Partial<VehicleMasterEntity>,
  ) {
    return this.vehicleMastersRepository.update(identifierConditions, {
      ...updateData,
      updatedAt: new Date(),
    });
  }

  async findAll(findOptions: VehicleQueryDto) {
    try {
      const { dataQuery, countQuery, params, countParams } = getVehicleQuery(findOptions);
      const statsQuery = getVehicleStatsQuery();

      const [vehicles, totalResult, statsResult] = await Promise.all([
        this.vehicleMastersRepository.executeRawQuery(dataQuery, params) as Promise<any[]>,
        this.vehicleMastersRepository.executeRawQuery(countQuery, countParams) as Promise<
          { total: number }[]
        >,
        this.vehicleMastersRepository.executeRawQuery(statsQuery, []) as Promise<any[]>,
      ]);

      // Fetch config values for service due calculation
      const serviceIntervalKm = await this.getServiceIntervalKm();
      const serviceWarningKm = await this.getServiceWarningKm();

      // Add computed statuses to each vehicle
      const vehiclesWithComputedStatus = vehicles.map((vehicle) => {
        const serviceStatus = this.getServiceDueStatus(
          vehicle.lastServiceKm,
          vehicle.currentOdometerKm,
          serviceIntervalKm,
          serviceWarningKm,
        );

        return {
          ...vehicle,
          insuranceStatus: this.getDocumentStatus(
            vehicle.insuranceStartDate,
            vehicle.insuranceEndDate,
          ),
          pucStatus: this.getDocumentStatus(vehicle.pucStartDate, vehicle.pucEndDate),
          fitnessStatus: this.getDocumentStatus(vehicle.fitnessStartDate, vehicle.fitnessEndDate),
          ...serviceStatus,
        };
      });

      // Post-filter by computed statuses if provided (for consistency with SQL-level filtering)
      let filteredVehicles = vehiclesWithComputedStatus;

      // Filter by insuranceStatuses
      if (findOptions.insuranceStatuses && findOptions.insuranceStatuses.length > 0) {
        filteredVehicles = filteredVehicles.filter((vehicle) =>
          findOptions.insuranceStatuses.includes(vehicle.insuranceStatus),
        );
      }

      // Filter by pucStatuses
      if (findOptions.pucStatuses && findOptions.pucStatuses.length > 0) {
        filteredVehicles = filteredVehicles.filter((vehicle) =>
          findOptions.pucStatuses.includes(vehicle.pucStatus),
        );
      }

      // Filter by fitnessStatuses
      if (findOptions.fitnessStatuses && findOptions.fitnessStatuses.length > 0) {
        filteredVehicles = filteredVehicles.filter((vehicle) =>
          findOptions.fitnessStatuses.includes(vehicle.fitnessStatus),
        );
      }

      // Filter by serviceDueStatuses
      if (findOptions.serviceDueStatuses && findOptions.serviceDueStatuses.length > 0) {
        filteredVehicles = filteredVehicles.filter((vehicle) =>
          findOptions.serviceDueStatuses.includes(vehicle.serviceDueStatus),
        );
      }

      const stats = statsResult[0] || {};

      // Calculate service due stats from computed vehicles
      const serviceDueStats = vehiclesWithComputedStatus.reduce(
        (acc, vehicle) => {
          if (vehicle.serviceDueStatus === ServiceDueStatus.OK) {
            acc.ok++;
          } else if (vehicle.serviceDueStatus === ServiceDueStatus.DUE_SOON) {
            acc.dueSoon++;
          } else if (vehicle.serviceDueStatus === ServiceDueStatus.OVERDUE) {
            acc.overdue++;
          }
          return acc;
        },
        { ok: 0, dueSoon: 0, overdue: 0 },
      );

      // Determine if any computed status filter was applied
      const hasComputedStatusFilter =
        (findOptions.insuranceStatuses && findOptions.insuranceStatuses.length > 0) ||
        (findOptions.pucStatuses && findOptions.pucStatuses.length > 0) ||
        (findOptions.fitnessStatuses && findOptions.fitnessStatuses.length > 0) ||
        (findOptions.serviceDueStatuses && findOptions.serviceDueStatuses.length > 0);

      return {
        stats: {
          total: Number(stats.total || 0),
          byStatus: {
            available: Number(stats.available || 0),
            atOffice: Number(stats.atOffice || 0),
            assigned: Number(stats.assigned || 0),
            underMaintenance: Number(stats.underMaintenance || 0),
            damaged: Number(stats.damaged || 0),
            retired: Number(stats.retired || 0),
          },
          byFuelType: {
            petrol: Number(stats.petrol || 0),
            diesel: Number(stats.diesel || 0),
            cng: Number(stats.cng || 0),
            electric: Number(stats.electric || 0),
            hybrid: Number(stats.hybrid || 0),
          },
          insuranceStatus: {
            active: Number(stats.insuranceActive || 0),
            expiringSoon: Number(stats.insuranceExpiringSoon || 0),
            expired: Number(stats.insuranceExpired || 0),
            notApplicable: Number(stats.insuranceNotApplicable || 0),
          },
          pucStatus: {
            active: Number(stats.pucActive || 0),
            expiringSoon: Number(stats.pucExpiringSoon || 0),
            expired: Number(stats.pucExpired || 0),
            notApplicable: Number(stats.pucNotApplicable || 0),
          },
          fitnessStatus: {
            active: Number(stats.fitnessActive || 0),
            expiringSoon: Number(stats.fitnessExpiringSoon || 0),
            expired: Number(stats.fitnessExpired || 0),
            notApplicable: Number(stats.fitnessNotApplicable || 0),
          },
          serviceDueStatus: {
            ok: serviceDueStats.ok,
            dueSoon: serviceDueStats.dueSoon,
            overdue: serviceDueStats.overdue,
          },
          handoverStatus: {
            initiated: Number(stats.handoverInitiated || 0),
            accepted: Number(stats.handoverAccepted || 0),
          },
        },
        records: filteredVehicles,
        totalRecords: hasComputedStatusFilter
          ? filteredVehicles.length
          : totalResult[0]?.total || 0,
      };
    } catch (error) {
      throw error;
    }
  }

  async findOneOrFail(findOptions: FindOneOptions<VehicleMasterEntity>) {
    try {
      const vehicle = await this.vehicleMastersRepository.findOne(findOptions);
      if (!vehicle) {
        throw new NotFoundException(VEHICLE_MASTERS_ERRORS.VEHICLE_NOT_FOUND);
      }
      return vehicle;
    } catch (error) {
      throw error;
    }
  }

  async update(
    identifierConditions: FindOptionsWhere<VehicleMasterEntity>,
    updateData: UpdateVehicleDto & { updatedBy: string },
    vehicleFiles: string[] = [],
  ) {
    try {
      const vehicle = await this.findOneOrFail({ where: identifierConditions });

      // Validate dates
      this.validateDates(updateData);

      await this.validateAssignedUser(updateData.assignedTo);

      // Get current active version
      const currentVersion = await this.vehicleVersionsService.findOne({
        where: { vehicleMasterId: vehicle.id, isActive: true },
      });

      return await this.dataSource.transaction(async (entityManager) => {
        // Deactivate current version
        if (currentVersion) {
          await this.vehicleVersionsService.update(
            { id: currentVersion.id },
            { isActive: false, updatedBy: updateData.updatedBy },
            entityManager,
          );
        }

        // Helper to convert Date to string
        const toDateString = (date: Date | string | null | undefined): string | undefined => {
          if (!date) return undefined;
          if (date instanceof Date) return date.toISOString().split('T')[0];
          return date;
        };

        // Create new version with merged data
        const newVersion = await this.vehicleVersionsService.create(
          {
            vehicleMasterId: vehicle.id,
            registrationNo: currentVersion?.registrationNo || vehicle.registrationNo,
            brand: updateData.brand || currentVersion?.brand || '',
            model: updateData.model || currentVersion?.model || '',
            mileage: updateData.mileage || currentVersion?.mileage || '',
            fuelType: updateData.fuelType || currentVersion?.fuelType,
            purchaseDate:
              toDateString(updateData.purchaseDate) || toDateString(currentVersion?.purchaseDate),
            dealerName: updateData.dealerName || currentVersion?.dealerName,
            insuranceStartDate:
              toDateString(updateData.insuranceStartDate) ||
              toDateString(currentVersion?.insuranceStartDate),
            insuranceEndDate:
              toDateString(updateData.insuranceEndDate) ||
              toDateString(currentVersion?.insuranceEndDate),
            pucStartDate:
              toDateString(updateData.pucStartDate) || toDateString(currentVersion?.pucStartDate),
            pucEndDate:
              toDateString(updateData.pucEndDate) || toDateString(currentVersion?.pucEndDate),
            fitnessStartDate:
              toDateString(updateData.fitnessStartDate) ||
              toDateString(currentVersion?.fitnessStartDate),
            fitnessEndDate:
              toDateString(updateData.fitnessEndDate) ||
              toDateString(currentVersion?.fitnessEndDate),
            status: (updateData.status ||
              currentVersion?.status ||
              VehicleStatus.AVAILABLE) as VehicleStatus,
            assignedTo: updateData.assignedTo || currentVersion?.assignedTo,
            remarks:
              updateData.remarks !== undefined ? updateData.remarks : currentVersion?.remarks,
            additionalData: updateData.additionalData || currentVersion?.additionalData,
            lastServiceKm:
              updateData.lastServiceKm !== undefined
                ? updateData.lastServiceKm
                : currentVersion?.lastServiceKm ?? 0,
            lastServiceDate:
              toDateString(updateData.lastServiceDate) ||
              toDateString(currentVersion?.lastServiceDate),
            createdBy: updateData.updatedBy,
          },
          entityManager,
        );

        // Create update event
        const updateEvent = await this.vehicleEventsService.create(
          {
            vehicleMasterId: vehicle.id,
            eventType: VehicleEventTypes.UPDATED,
            createdBy: updateData.updatedBy,
          },
          entityManager,
        );

        // Create vehicle files if provided - linked to new version and UPDATED event
        if (vehicleFiles && vehicleFiles.length > 0) {
          await this.vehicleFilesService.create(
            {
              vehicleMasterId: vehicle.id,
              vehicleVersionId: newVersion.id,
              fileType: VehicleFileTypes.VEHICLE_IMAGE,
              fileKeys: vehicleFiles,
              vehicleEventsId: updateEvent.id,
              createdBy: updateData.updatedBy,
            },
            entityManager,
          );
        }

        return this.utilityService.getSuccessMessage(
          VehicleMasterEntityFields.VEHICLE,
          DataSuccessOperationType.UPDATE,
        );
      });
    } catch (error) {
      throw error;
    }
  }

  private formatUserDetails(user: any) {
    if (!user) return null;
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      employeeId: user.employeeId,
    };
  }

  //Created seperate method because we need to return the vehicle with the active version and the computed statuses
  async findById(id: string) {
    try {
      const vehicle = await this.findOneOrFail({
        where: { id },
        relations: [
          'vehicleVersions',
          'vehicleVersions.assignedToUser',
          'vehicleVersions.createdByUser',
          'vehicleVersions.updatedByUser',
          'vehicleFiles',
          'createdByUser',
          'updatedByUser',
          'deletedByUser',
          'card',
        ],
      });

      // Get active version with user relations
      const activeVersion = await this.vehicleVersionsService.findOne({
        where: { vehicleMasterId: id, isActive: true },
        relations: ['assignedToUser', 'createdByUser', 'updatedByUser'],
      });

      if (!activeVersion) {
        throw new NotFoundException(VEHICLE_MASTERS_ERRORS.VEHICLE_NOT_FOUND);
      }

      const allFiles = vehicle.vehicleFiles?.filter((file) => !file.deletedAt) || [];

      const latestFiles = allFiles
        .filter(
          (file) =>
            file.vehicleVersionId === activeVersion.id &&
            file.fileType === VehicleFileTypes.VEHICLE_IMAGE,
        )
        .map((file) => ({
          id: file.id,
          fileKey: file.fileKey,
          fileType: file.fileType,
          label: file.label,
        }));

      const versionHistory = (
        vehicle.vehicleVersions?.filter((version) => !version.deletedAt) || []
      ).map((version) => ({
        ...version,
        assignedToUser: this.formatUserDetails(version.assignedToUser),
        createdByUser: this.formatUserDetails(version.createdByUser),
        updatedByUser: this.formatUserDetails(version.updatedByUser),
        files: allFiles.filter((file) => file.vehicleVersionId === version.id),
      }));

      return {
        id: vehicle.id,
        registrationNo: vehicle.registrationNo,
        createdAt: vehicle.createdAt,
        updatedAt: vehicle.updatedAt,
        createdBy: vehicle.createdBy,
        updatedBy: vehicle.updatedBy,
        deletedBy: vehicle.deletedBy,
        // User details for vehicle master
        createdByUser: this.formatUserDetails(vehicle.createdByUser),
        updatedByUser: this.formatUserDetails(vehicle.updatedByUser),
        deletedByUser: this.formatUserDetails(vehicle.deletedByUser),
        // Version details
        brand: activeVersion.brand,
        model: activeVersion.model,
        mileage: activeVersion.mileage,
        fuelType: activeVersion.fuelType,
        // Purchase
        purchaseDate: activeVersion.purchaseDate,
        dealerName: activeVersion.dealerName,
        // Insurance
        insuranceStartDate: activeVersion.insuranceStartDate,
        insuranceEndDate: activeVersion.insuranceEndDate,
        insuranceStatus: this.getDocumentStatus(
          activeVersion.insuranceStartDate,
          activeVersion.insuranceEndDate,
        ),
        // PUC
        pucStartDate: activeVersion.pucStartDate,
        pucEndDate: activeVersion.pucEndDate,
        pucStatus: this.getDocumentStatus(activeVersion.pucStartDate, activeVersion.pucEndDate),
        // Fitness
        fitnessStartDate: activeVersion.fitnessStartDate,
        fitnessEndDate: activeVersion.fitnessEndDate,
        fitnessStatus: this.getDocumentStatus(
          activeVersion.fitnessStartDate,
          activeVersion.fitnessEndDate,
        ),
        // Status
        status: activeVersion.status,
        assignedTo: activeVersion.assignedTo,
        assignedToUser: this.formatUserDetails(activeVersion.assignedToUser),
        remarks: activeVersion.remarks,
        additionalData: activeVersion.additionalData,
        // Service tracking
        lastServiceKm: activeVersion.lastServiceKm,
        lastServiceDate: activeVersion.lastServiceDate,
        // Related data - files from latest version only
        files: latestFiles,
        versionHistory,
        // Associated card details
        associatedCard: vehicle.card
          ? {
              id: vehicle.card.id,
              cardNumber: vehicle.card.cardNumber,
              cardType: vehicle.card.cardType,
              cardName: vehicle.card.cardName,
              holderName: vehicle.card.holderName,
              expiryDate: vehicle.card.expiryDate,
              expiryStatus: vehicle.card.expiryStatus,
            }
          : null,
      };
    } catch (error) {
      throw error;
    }
  }

  async delete(
    identifierConditions: FindOptionsWhere<VehicleMasterEntity>,
    deletedBy: string,
    entityManager?: EntityManager,
  ) {
    try {
      await this.findOneOrFail({ where: identifierConditions });
      await this.vehicleMastersRepository.delete(
        { ...identifierConditions, deletedBy },
        entityManager,
      );
      return this.utilityService.getSuccessMessage(
        VehicleMasterEntityFields.VEHICLE,
        DataSuccessOperationType.DELETE,
      );
    } catch (error) {
      throw error;
    }
  }

  async bulkDeleteVehicles(bulkDeleteDto: BulkDeleteVehicleDto) {
    const { vehicleIds, deletedBy, userRole } = bulkDeleteDto;
    const result = [];
    const errors = [];

    const isAdminOrHR = userRole === Roles.ADMIN || userRole === Roles.HR;

    for (const vehicleId of vehicleIds) {
      try {
        const deletedVehicle = await this.validateAndDeleteVehicle(
          vehicleId,
          deletedBy,
          isAdminOrHR,
        );
        result.push(deletedVehicle);
      } catch (error) {
        errors.push({
          vehicleId,
          error: error.message,
        });
      }
    }

    return {
      message: VEHICLE_MASTERS_SUCCESS_MESSAGES.VEHICLE_DELETE_PROCESSED.replace(
        '{length}',
        vehicleIds.length.toString(),
      )
        .replace('{success}', result.length.toString())
        .replace('{error}', errors.length.toString()),
      result,
      errors,
    };
  }

  private async validateAndDeleteVehicle(
    vehicleId: string,
    deletedBy: string,
    isAdminOrHR: boolean,
  ) {
    const vehicle = await this.vehicleMastersRepository.findOne({
      where: { id: vehicleId },
      relations: ['card'],
    });

    if (!vehicle) {
      throw new NotFoundException(VEHICLE_MASTERS_ERRORS.VEHICLE_NOT_FOUND);
    }

    if (vehicle.deletedAt) {
      throw new BadRequestException(VEHICLE_MASTERS_ERRORS.VEHICLE_ALREADY_DELETED);
    }

    const activeVersion = await this.vehicleVersionsService.findOne({
      where: { vehicleMasterId: vehicleId, isActive: true },
    });

    const isUnheld =
      activeVersion?.status === VehicleStatus.AVAILABLE ||
      activeVersion?.status === VehicleStatus.AT_OFFICE;
    if (!isAdminOrHR && !isUnheld) {
      throw new BadRequestException(
        VEHICLE_MASTERS_ERRORS.VEHICLE_CANNOT_DELETE_ASSIGNED.replace(
          '{status}',
          activeVersion?.status || 'UNKNOWN',
        ),
      );
    }

    // vehicle.card is null if the card was already soft-deleted (TypeORM filters it out)
    if (vehicle.card) {
      throw new BadRequestException(VEHICLE_MASTERS_ERRORS.VEHICLE_CANNOT_DELETE_CARD_LINKED);
    }

    await this.vehicleMastersRepository.delete({ id: vehicleId, deletedBy });

    return {
      vehicleId,
      message: VEHICLE_MASTERS_SUCCESS_MESSAGES.VEHICLE_DELETE_SUCCESS,
      previousStatus: activeVersion?.status,
    };
  }

  async getAssignedVehicle(userId: string) {
    try {
      // Find the active vehicle version assigned to the user
      const vehicleVersion = await this.vehicleVersionsService.findOne({
        where: { assignedTo: userId, isActive: true },
        relations: ['vehicleMaster', 'vehicleMaster.card'],
      });

      if (!vehicleVersion) {
        throw new NotFoundException(VEHICLE_MASTERS_ERRORS.NO_VEHICLE_ASSIGNED);
      }

      const vehicle = vehicleVersion.vehicleMaster;

      return {
        vehicle: {
          id: vehicle.id,
          registrationNo: vehicle.registrationNo,
          brand: vehicleVersion.brand,
          model: vehicleVersion.model,
          fuelType: vehicleVersion.fuelType,
          mileage: vehicleVersion.mileage,
          status: vehicleVersion.status,
          purchaseDate: vehicleVersion.purchaseDate,
          dealerName: vehicleVersion.dealerName,
          insuranceStartDate: vehicleVersion.insuranceStartDate,
          insuranceEndDate: vehicleVersion.insuranceEndDate,
          pucStartDate: vehicleVersion.pucStartDate,
          pucEndDate: vehicleVersion.pucEndDate,
          fitnessStartDate: vehicleVersion.fitnessStartDate,
          fitnessEndDate: vehicleVersion.fitnessEndDate,
          lastServiceKm: vehicleVersion.lastServiceKm,
          lastServiceDate: vehicleVersion.lastServiceDate,
          remarks: vehicleVersion.remarks,
        },
        card: vehicle.card
          ? {
              id: vehicle.card.id,
              cardNumber: vehicle.card.cardNumber,
              cardType: vehicle.card.cardType,
              cardName: vehicle.card.cardName,
              holderName: vehicle.card.holderName,
              expiryDate: vehicle.card.expiryDate,
              expiryStatus: vehicle.card.expiryStatus,
            }
          : null,
      };
    } catch (error) {
      throw error;
    }
  }
}
