import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SalaryStructureService } from './salary-structure.service';
import {
  CreateSalaryStructureDto,
  UpdateSalaryStructureDto,
  ApplyIncrementDto,
  GetSalaryStructureDto,
  UpdateFoodAllowanceDto,
  ApplyPayrollRulesDto,
  UpdateCompanyFoodAllowanceDto,
} from './dto';
import { SalaryStructureUserInterceptor } from './interceptors/salary-structure-user.interceptor';
import { SalaryStructureParamUserInterceptor } from './interceptors/salary-structure-param-user.interceptor';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Salary Structures')
@ApiBearerAuth('JWT-auth')
@Controller('salary-structures')
export class SalaryStructureController {
  constructor(private readonly salaryStructureService: SalaryStructureService) {}

  @Post()
  @RequiredPermission('salary-structure.edit')
  @ApiOperation({
    summary: 'Create salary structure',
    description: 'Creates a new salary structure for an employee.',
  })
  async create(@Body() createDto: CreateSalaryStructureDto, @Request() req: any) {
    const createdBy = req?.user?.id;
    return await this.salaryStructureService.create(createDto, createdBy);
  }

  @Get()
  @ApiOperation({
    summary: 'Get all salary structures',
    description: 'Retrieves a list of salary structures with optional filtering and pagination.',
  })
  @UseInterceptors(SalaryStructureUserInterceptor)
  async findAll(@Query() query: GetSalaryStructureDto) {
    return await this.salaryStructureService.findAll(query);
  }

  @Get('food-allowances')
  @ApiOperation({
    summary: 'Food allowance of every employee',
    description:
      'Company monthly amount plus each employee on payroll with their own amount (null = company amount) and the amount they get.',
  })
  async getFoodAllowances(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    return await this.salaryStructureService.getFoodAllowances(
      page ? Number(page) : 1,
      limit ? Number(limit) : 25,
      search,
    );
  }

  @Get('food-allowances/company')
  @ApiOperation({ summary: 'Company monthly food allowance in force today' })
  async getCompanyFoodAllowance() {
    return { amount: await this.salaryStructureService.getCompanyFoodAllowance() };
  }

  @Post('food-allowances/company')
  @RequiredPermission('food-allowance.edit')
  @ApiOperation({
    summary: 'Set the company food allowance from a date',
    description:
      'Adds a food_allowance configuration version (or updates the one starting that day). Employees without their own amount follow it.',
  })
  async updateCompanyFoodAllowance(
    @Body() dto: UpdateCompanyFoodAllowanceDto,
    @Request() req: any,
  ) {
    return await this.salaryStructureService.updateCompanyFoodAllowance(
      dto,
      req?.user?.id,
      req.timezone,
    );
  }

  @Get('food-allowances/:userId/history')
  @ApiOperation({
    summary: 'Food allowance change history for one employee',
    description: 'All past and present food allowance amounts for the employee, most-recent first.',
  })
  async getFoodAllowanceHistory(@Param('userId') userId: string) {
    return this.salaryStructureService.getFoodAllowanceHistory(userId);
  }

  @Patch('food-allowances/:userId')
  @RequiredPermission('food-allowance.edit')
  @ApiOperation({
    summary: 'Set an employee food allowance',
    description: 'Own monthly amount; null or the company amount = follow the company amount.',
  })
  async updateFoodAllowance(
    @Param('userId') userId: string,
    @Body() dto: UpdateFoodAllowanceDto,
    @Request() req: any,
  ) {
    return await this.salaryStructureService.updateFoodAllowance(
      userId,
      dto,
      req?.user?.id,
      req.timezone,
    );
  }

  @Post('apply-payroll-rules')
  @RequiredPermission('payroll-rules.apply')
  @ApiOperation({
    summary: 'Revise all salary structures under the payroll rules',
    description:
      'Re-splits each active gross by the salary split rule and recalculates PF / ESIC / net / CTC under the rules in force on effectiveFrom.',
  })
  async applyPayrollRules(@Body() dto: ApplyPayrollRulesDto, @Request() req: any) {
    return await this.salaryStructureService.applyPayrollRules(dto, req?.user?.id, req.timezone);
  }

  @Get('user/:userId')
  @ApiOperation({
    summary: 'Get active salary structure by user ID',
    description: 'Retrieves the active salary structure for a specific user.',
  })
  @UseInterceptors(SalaryStructureParamUserInterceptor)
  async findByUserId(@Param('userId') userId: string) {
    return await this.salaryStructureService.findActiveByUserId(userId);
  }

  @Get('user/:userId/history')
  @ApiOperation({
    summary: 'Get salary history by user ID',
    description: 'Retrieves the complete salary history for a specific user.',
  })
  @UseInterceptors(SalaryStructureParamUserInterceptor)
  async getSalaryHistory(@Param('userId') userId: string) {
    return await this.salaryStructureService.findSalaryHistory(userId);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get salary structure by ID',
    description: 'Retrieves a specific salary structure by its ID.',
  })
  async findOne(@Param('id') id: string) {
    return await this.salaryStructureService.findOne(id);
  }

  @Get(':id/change-history')
  @ApiOperation({
    summary: 'Get salary structure change history',
    description: 'Retrieves the change history for a specific salary structure.',
  })
  async getChangeHistory(@Param('id') id: string) {
    return await this.salaryStructureService.getChangeHistory(id);
  }

  @Patch(':id')
  @RequiredPermission('salary-structure.edit')
  @ApiOperation({
    summary: 'Update salary structure',
    description: 'Updates an existing salary structure with the provided data.',
  })
  async update(
    @Param('id') id: string,
    @Body() updateDto: UpdateSalaryStructureDto,
    @Request() req: any,
  ) {
    const updatedBy = req?.user?.id;
    return await this.salaryStructureService.update(id, updateDto, updatedBy);
  }

  @Post('increment')
  @RequiredPermission('salary-structure.add-increment')
  @ApiOperation({
    summary: 'Apply salary increment',
    description:
      'Applies a salary increment to an employee based on the provided increment details.',
  })
  async applyIncrement(@Body() incrementDto: ApplyIncrementDto, @Request() req: any) {
    const appliedBy = req?.user?.id;
    return await this.salaryStructureService.applyIncrement(incrementDto, appliedBy, req.timezone);
  }
}
