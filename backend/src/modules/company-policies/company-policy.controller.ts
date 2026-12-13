import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { CompanyPolicyService } from './company-policy.service';
import {
  ChangeCompanyPolicyStatusDto,
  CreateCompanyPolicyDto,
  ReorderCompanyPoliciesDto,
  UpdateCompanyPolicyDto,
} from './dto';
import { COMPANY_POLICY_PERMISSIONS } from './constants/company-policy.constants';

@ApiTags('Company Policies')
@ApiBearerAuth('JWT-auth')
@Controller('company-policies')
export class CompanyPolicyController {
  constructor(private readonly service: CompanyPolicyService) {}

  @Get()
  @ApiOperation({ summary: 'The active policies, in order (every signed-in employee)' })
  listActive() {
    return this.service.listActive();
  }

  @Get('manage')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Every policy, hidden ones too' })
  listAll() {
    return this.service.listAll();
  }

  @Patch('reorder')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Save the order of the policies' })
  reorder(@Body() dto: ReorderCompanyPoliciesDto, @GetUser('id') userId: string) {
    return this.service.reorder(dto, userId);
  }

  @Get(':id')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'One policy' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id);
  }

  @Get(':id/versions')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Every saved version of a policy, newest first' })
  versions(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.versions(id);
  }

  @Post()
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Add a policy' })
  create(@Body() dto: CreateCompanyPolicyDto, @GetUser('id') userId: string) {
    return this.service.create(dto, userId);
  }

  @Patch(':id')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Edit a policy (saved as a new version)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCompanyPolicyDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.update(id, dto, userId);
  }

  @Patch(':id/status')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Show or hide a policy' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeCompanyPolicyStatusDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.changeStatus(id, dto, userId);
  }

  @Delete(':id')
  @RequiredPermission(COMPANY_POLICY_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Delete a policy' })
  remove(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.service.remove(id, userId);
  }
}
