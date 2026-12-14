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
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { AssetMastersService } from './asset-masters.service';
import {
  CreateAssetDto,
  UpdateAssetDto,
  AssetQueryDto,
  BulkDeleteAssetDto,
  AssetListResponseDto,
  MarkLostDto,
  MarkRecoveredDto,
} from './dto';
import {
  FIELD_NAMES,
  FILE_UPLOAD_FOLDER_NAMES,
} from '../common/file-upload/constants/files.constants';
import {
  ApiBearerAuth,
  ApiBody,
  ApiTags,
  ApiConsumes,
  ApiResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ValidateAndUploadFiles } from '../common/file-upload/decorator/file.decorator';
import { AssetActionDto } from './dto/asset-action.dto';
import {
  ASSET_ACTION_DEFAULT_PERMISSION,
  ASSET_ACTION_PERMISSIONS,
} from './constants/asset-masters.constants';
import { ManagedUsersService } from '../user-delegations/managed-users.service';
import { GenerateAssetReportDto } from './dto/generate-asset-report.dto';
import { Public } from '../auth/decorators/public.decorator';
import {
  RequiredAnyPermission,
  RequiredPermission,
} from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Asset Management')
@ApiBearerAuth('JWT-auth')
@Controller('assets')
export class AssetMastersController {
  constructor(
    private readonly assetMastersService: AssetMastersService,
    private readonly managedUsersService: ManagedUsersService,
  ) {}

  @Post()
  @RequiredPermission('asset.add')
  @ApiOperation({
    summary: 'Create a new asset',
    description:
      'Creates a new asset with optional file attachments. Supports multipart/form-data for file uploads.',
  })
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.ASSET_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    type: CreateAssetDto,
    required: true,
  })
  create(
    @Request() { user: { id: createdBy } }: { user: { id: string } },
    @Body() createAssetDto: CreateAssetDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.ASSET_FILES)
    { assetFiles }: { assetFiles: string[] } = { assetFiles: [] },
  ) {
    return this.assetMastersService.create(
      {
        ...createAssetDto,
        createdBy,
      },
      assetFiles,
    );
  }

  @Post('action')
  @RequiredAnyPermission(
    'asset.handover-initiate',
    'asset.handover-accepted',
    'asset.handover-rejected',
    'asset.handover-cancelled',
    'asset.return-initiate',
    'asset.return-cancelled',
    'asset.return-accepted',
    'asset.return-rejected',
    'asset.deallocate',
    'asset.retire',
    'asset.edit',
    'asset.mark-lost',
    'asset.mark-recovered',
    'asset.send-for-repair',
    'asset.repair-returned',
    'asset.external-handover',
    'asset.external-returned',
  )
  @ApiOperation({
    summary: 'Perform an action on an asset',
    description:
      'Executes a specific action on an asset (e.g., approve, reject, transfer) with optional file attachments.',
  })
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.ASSET_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    type: AssetActionDto,
    required: true,
  })
  async action(
    @Request()
    { user: { id: createdBy, activeRole } }: { user: { id: string; activeRole?: string } },
    @Body() assetActionDto: AssetActionDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.ASSET_FILES)
    { assetFiles }: { assetFiles: string[] } = { assetFiles: [] },
  ) {
    await this.managedUsersService.assertPermission(
      createdBy,
      activeRole,
      ASSET_ACTION_PERMISSIONS[assetActionDto.action] ?? ASSET_ACTION_DEFAULT_PERMISSION,
    );
    return this.assetMastersService.action(
      { ...assetActionDto, fromUserId: createdBy, activeRole },
      assetFiles,
      createdBy,
    );
  }

  @Post('report/pdf')
  @RequiredPermission('asset.export')
  @ApiOperation({
    summary: 'Generate an Asset Report PDF for selected assets',
    description:
      'Accepts a list of asset master IDs and returns a download URL for a branded, ' +
      'client-ready Asset Report PDF (asset details with calibration & warranty status). ' +
      'Always regenerated fresh.',
  })
  async generateReport(@Body() dto: GenerateAssetReportDto) {
    return await this.assetMastersService.generateAssetReport(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Get all assets',
    description:
      'Retrieves a paginated list of assets based on query parameters. Supports filtering, sorting, and pagination.',
  })
  @ApiResponse({ status: 200, type: AssetListResponseDto })
  async findAll(@Query() query: AssetQueryDto): Promise<AssetListResponseDto> {
    return await this.assetMastersService.findAll(query);
  }

  @Get('lost')
  @ApiOperation({
    summary: 'List currently lost assets',
    description:
      'Returns all assets with status = LOST, joined with previous assignee, marked-by user, and recovery expense.',
  })
  async findLost() {
    return await this.assetMastersService.findLost();
  }

  @Public()
  @Get('public/:assetMasterId')
  @ApiOperation({
    summary: 'Get asset details by master id (public)',
    description:
      'Public (no auth) lookup of a single asset by its master id. Returns the same detailed ' +
      'payload as GET /assets/:id. Intended for QR / external asset lookups.',
  })
  async findOnePublic(@Param('assetMasterId') assetMasterId: string) {
    return await this.assetMastersService.findOneWithDetails(assetMasterId);
  }

  @Public()
  @Get('public/:assetMasterId/calibration-certificate')
  @ApiOperation({
    summary: 'View an asset calibration certificate (public redirect)',
    description:
      "Public (no auth) — resolves the asset's current calibration certificate and redirects " +
      'to a fresh download URL. Backs the "View Certificate" link in the Asset Report PDF so ' +
      'the link never expires.',
  })
  async calibrationCertificate(
    @Param('assetMasterId') assetMasterId: string,
    @Res() res: Response,
  ) {
    const { url } = await this.assetMastersService.getCalibrationCertificateUrl(assetMasterId);
    return res.redirect(url);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get asset details',
    description:
      'Retrieves detailed information about a specific asset by ID, including all related data.',
  })
  async findOne(@Param('id') id: string) {
    return await this.assetMastersService.findOneWithDetails(id);
  }

  @Patch(':id')
  @RequiredPermission('asset.edit')
  @ApiOperation({
    summary: 'Update an asset',
    description:
      'Updates an existing asset by ID. Supports partial updates and optional file attachments.',
  })
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.ASSET_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    type: UpdateAssetDto,
    required: true,
  })
  update(
    @Request() { user: { id: createdBy } }: { user: { id: string } },
    @Param('id') id: string,
    @Body() updateAssetDto: UpdateAssetDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.ASSET_FILES)
    { assetFiles }: { assetFiles: string[] } = { assetFiles: [] },
  ) {
    return this.assetMastersService.update({ id }, { ...updateAssetDto, createdBy }, assetFiles);
  }

  @Delete(':id')
  @RequiredPermission('asset.delete')
  @ApiOperation({
    summary: 'Delete an asset',
    description: 'Permanently deletes a specific asset by ID. This action cannot be undone.',
  })
  delete(
    @Request() { user: { id: deletedBy } }: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.assetMastersService.delete({ id }, deletedBy);
  }

  @Delete()
  @RequiredPermission('asset.delete')
  @ApiOperation({
    summary: 'Bulk delete assets',
    description: 'Deletes multiple assets at once based on the provided list of asset IDs.',
  })
  @ApiBody({ type: BulkDeleteAssetDto })
  bulkDeleteAssets(
    @Request() { user: { id: deletedBy, role: userRole } }: { user: { id: string; role: string } },
    @Body() bulkDeleteDto: BulkDeleteAssetDto,
  ) {
    return this.assetMastersService.bulkDeleteAssets({
      ...bulkDeleteDto,
      deletedBy,
      userRole,
    });
  }

  // ==================== LOST / RECOVERED FLOW ====================

  @Post(':assetMasterId/mark-lost')
  @RequiredPermission('asset.mark-lost')
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.ASSET_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: MarkLostDto })
  @ApiOperation({
    summary: 'Mark asset as LOST',
    description:
      'Updates asset status to LOST, creates an event with metadata + files, ' +
      'and (if recoveryAmount > 0 and asset was assigned) charges the previous assignee through a ' +
      'CREDIT entry on their expense ledger.',
  })
  async markLost(
    @Request() req: any,
    @Param('assetMasterId') assetMasterId: string,
    @Body() dto: MarkLostDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.ASSET_FILES)
    { assetFiles }: { assetFiles: string[] } = { assetFiles: [] },
  ) {
    const actorUserId = req?.user?.id;
    return await this.assetMastersService.markLost(assetMasterId, dto, assetFiles, actorUserId);
  }

  @Post(':assetMasterId/mark-recovered')
  @RequiredPermission('asset.mark-recovered')
  @UseInterceptors(FileFieldsInterceptor([{ name: FIELD_NAMES.ASSET_FILES, maxCount: 10 }]))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: MarkRecoveredDto })
  @ApiOperation({
    summary: 'Mark previously LOST asset as RECOVERED',
    description:
      'Updates asset status to AVAILABLE, creates a RECOVERED event. ' +
      'If refundRecoveryAmount=true, automatically creates a DEBIT entry reversing the original recovery charge.',
  })
  async markRecovered(
    @Request() req: any,
    @Param('assetMasterId') assetMasterId: string,
    @Body() dto: MarkRecoveredDto,
    @ValidateAndUploadFiles(FILE_UPLOAD_FOLDER_NAMES.ASSET_FILES)
    { assetFiles }: { assetFiles: string[] } = { assetFiles: [] },
  ) {
    const actorUserId = req?.user?.id;
    return await this.assetMastersService.markRecovered(
      assetMasterId,
      dto,
      assetFiles,
      actorUserId,
    );
  }
}
