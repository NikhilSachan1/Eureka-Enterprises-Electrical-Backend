import { Controller, Post, Get, Patch, Body, Query, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ConfigSettingService } from './config-setting.service';
import { ConfigOptionService } from './config-option.service';
import {
  AddConfigOptionDto,
  CreateConfigSettingDto,
  GetConfigSettingDto,
  UpdateConfigSettingDto,
} from './dto';
import { CONFIG_OPTION_PERMISSION } from './constants/config-option.constants';
import {
  RequiredAnyPermission,
  RequiredPermission,
} from 'src/modules/auth/decorators/required-permission.decorator';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';

@ApiTags('Config Settings')
@ApiBearerAuth('JWT-auth')
@Controller('config-settings')
export class ConfigSettingController {
  constructor(
    private readonly configSettingService: ConfigSettingService,
    private readonly configOptionService: ConfigOptionService,
  ) {}

  @Post('options')
  @RequiredPermission(CONFIG_OPTION_PERMISSION)
  @ApiOperation({
    summary: 'Add a missing dropdown option',
    description:
      'Appends a bank name, or a city under its state, when it is not in the list yet. Returns the existing option instead of adding a duplicate.',
  })
  async addOption(@Body() dto: AddConfigOptionDto, @GetUser('id') userId: string) {
    return await this.configOptionService.addOption(dto, userId);
  }

  @Post()
  @RequiredAnyPermission('configuration.add', 'configuration.edit')
  @ApiOperation({
    summary: 'Create a new config setting',
    description: 'Creates a new configuration setting with the provided details.',
  })
  async create(@Body() createConfigSettingDto: CreateConfigSettingDto) {
    return await this.configSettingService.create(createConfigSettingDto);
  }

  @Get()
  @ApiOperation({
    summary: 'Get all config settings',
    description:
      'Retrieves a list of all configuration settings based on the provided query parameters.',
  })
  async findAll(@Query() getConfigSettingDto: GetConfigSettingDto) {
    return await this.configSettingService.findAll(getConfigSettingDto);
  }

  @Patch(':id')
  @RequiredPermission('configuration.edit')
  @ApiOperation({
    summary: 'Update a config setting',
    description:
      'Updates an existing config setting by its ID. Value is validated against the parent configuration valueType.',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateConfigSettingDto: UpdateConfigSettingDto,
  ) {
    return await this.configSettingService.update(id, updateConfigSettingDto);
  }
}
