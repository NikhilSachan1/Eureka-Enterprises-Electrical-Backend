import {
  Controller,
  Post,
  Body,
  Request,
  UseInterceptors,
  Patch,
  Param,
  Delete,
  Query,
  Get,
} from '@nestjs/common';
import { VehicleMastersService } from './vehicle-masters.service';
import { CreateVehicleDto, UpdateVehicleDto, VehicleQueryDto, BulkDeleteVehicleDto } from './dto';
import {
  FIELD_NAMES,
  FILE_UPLOAD_FOLDER_NAMES,
} from '../common/file-upload/constants/files.constants';
import {
  ApiBearerAuth,
  ApiBody,
  ApiTags,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
} from '@nestjs/swagger';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ValidateAndUploadFiles } from '../common/file-upload/decorator/file.decorator';
import { VehicleActionDto } from './dto/vehicle-action.dto';
import {
  VEHICLE_ACTION_DEFAULT_PERMISSION,
  VEHICLE_ACTION_PERMISSIONS,
} from './constants/vehicle-masters.constants';
import { ManagedUsersService } from '../user-delegations/managed-users.service';
import { VehicleUserInterceptor } from './interceptors/vehicle-user.interceptor';
import {
  RequiredAnyPermission,
  RequiredPermission,
} from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Vehicle Management')
@ApiBearerAuth('JWT-auth')
@Controller('vehicles')
export class VehicleMastersController {
  constructor(
    private readonly vehicleMastersService: VehicleMastersService,
    private readonly managedUsersService: ManagedUsersService,
  ) {}

  @Post()
  @RequiredPermission('vehicle.add')
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.VEHICLE_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Create a new vehicle',
    description:
      'Creates a new vehicle record with optional file uploads. Supports multipart/form-data for file attachments.',
  })
  @ApiBody({
    type: CreateVehicleDto,
    required: true,
  })
  create(
    @Request() { user: { id: createdBy } }: { user: { id: string } },
    @Body() createVehicleDto: CreateVehicleDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.VEHICLE_FILES)
    { vehicleFiles }: { vehicleFiles: string[] } = { vehicleFiles: [] },
  ) {
    return this.vehicleMastersService.create(
      {
        ...createVehicleDto,
        createdBy,
      },
      vehicleFiles,
    );
  }

  @Post('action')
  @RequiredAnyPermission(
    'vehicle.handover-initiate',
    'vehicle.handover-accepted',
    'vehicle.handover-rejected',
    'vehicle.handover-cancelled',
    'vehicle.return-initiate',
    'vehicle.return-cancelled',
    'vehicle.return-accepted',
    'vehicle.return-rejected',
    'vehicle.deallocate',
    'vehicle.edit',
  )
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.VEHICLE_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Perform vehicle action',
    description:
      'Executes a specific action on a vehicle (e.g., transfer, status change) with optional file uploads.',
  })
  @ApiBody({
    type: VehicleActionDto,
    required: true,
  })
  async action(
    @Request()
    { user: { id: createdBy, activeRole } }: { user: { id: string; activeRole?: string } },
    @Body() vehicleActionDto: VehicleActionDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.VEHICLE_FILES)
    { vehicleFiles }: { vehicleFiles: string[] } = { vehicleFiles: [] },
  ) {
    await this.managedUsersService.assertPermission(
      createdBy,
      activeRole,
      VEHICLE_ACTION_PERMISSIONS[vehicleActionDto.action] ?? VEHICLE_ACTION_DEFAULT_PERMISSION,
    );
    return this.vehicleMastersService.action(
      { ...vehicleActionDto, fromUserId: createdBy, activeRole },
      vehicleFiles,
      createdBy,
    );
  }

  @Get()
  @ApiOperation({
    summary: 'Get all vehicles',
    description:
      'Retrieves a list of vehicles based on query parameters. Supports filtering, pagination, and sorting.',
  })
  async findAll(@Query() query: VehicleQueryDto) {
    return await this.vehicleMastersService.findAll(query);
  }

  @Get('assigned')
  @UseInterceptors(VehicleUserInterceptor)
  @ApiOperation({
    summary: 'Get assigned vehicle',
    description:
      'Retrieves the vehicle assigned to a user along with the associated card details. Omit userId for your own. ' +
      'Office roles may pass anybody; everyone else may pass themselves or someone they manage for fuel ' +
      '(GET /user-delegations/managed-users?module=fuel), otherwise 403.',
  })
  @ApiQuery({
    name: 'userId',
    required: false,
    description:
      'Whose vehicle. Omit for your own. Must be yourself or someone you manage for fuel.',
  })
  async getAssignedVehicle(@Query('userId') userId: string) {
    return await this.vehicleMastersService.getAssignedVehicle(userId);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get vehicle details',
    description: 'Retrieves detailed information about a specific vehicle by its ID.',
  })
  async findOne(@Param('id') id: string) {
    return await this.vehicleMastersService.findById(id);
  }

  @Patch(':id')
  @RequiredPermission('vehicle.edit')
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.VEHICLE_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Update vehicle information',
    description:
      'Updates an existing vehicle record with new information and optional file uploads.',
  })
  @ApiBody({
    type: UpdateVehicleDto,
    required: true,
  })
  update(
    @Request() { user: { id: updatedBy } }: { user: { id: string } },
    @Param('id') id: string,
    @Body() updateVehicleDto: UpdateVehicleDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.VEHICLE_FILES)
    { vehicleFiles }: { vehicleFiles: string[] } = { vehicleFiles: [] },
  ) {
    return this.vehicleMastersService.update(
      { id },
      { ...updateVehicleDto, updatedBy },
      vehicleFiles,
    );
  }

  @Delete()
  @RequiredPermission('vehicle.delete')
  @ApiOperation({
    summary: 'Bulk delete vehicles',
    description: 'Deletes multiple vehicles at once based on the provided list of vehicle IDs.',
  })
  bulkDeleteVehicles(
    @Request() { user: { id: deletedBy, role: userRole } }: { user: { id: string; role: string } },
    @Body() bulkDeleteDto: BulkDeleteVehicleDto,
  ) {
    return this.vehicleMastersService.bulkDeleteVehicles({
      ...bulkDeleteDto,
      deletedBy,
      userRole,
    });
  }

  @Delete(':id')
  @RequiredPermission('vehicle.delete')
  @ApiOperation({
    summary: 'Delete a vehicle',
    description: 'Permanently deletes a specific vehicle by its ID.',
  })
  delete(
    @Request() { user: { id: deletedBy } }: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.vehicleMastersService.delete({ id }, deletedBy);
  }
}
