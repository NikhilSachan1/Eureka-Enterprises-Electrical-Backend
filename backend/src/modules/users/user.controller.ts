import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserService } from './user.service';
import { EmployeeIdCardService } from './employee-id-card.service';
import {
  BulkDeleteUserDto,
  CreateEmployeeWithSalaryDto,
  GetUsersDto,
  RejoinEmployeeDto,
  ResendPasswordLinkDto,
  UpdateUserDto,
} from './dto';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  RequiredAnyPermission,
  RequiredPermission,
} from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('User')
@ApiBearerAuth('JWT-auth')
@Controller('user')
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly employeeIdCardService: EmployeeIdCardService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Get all users',
    description: 'Retrieves a paginated list of users with optional filtering and sorting.',
  })
  async findAll(@Query() query: GetUsersDto) {
    return await this.userService.findAll(query);
  }

  @Get('dropdown-options')
  @ApiOperation({
    summary: 'Get user dropdown options',
    description: 'Retrieves user options formatted for dropdown/select components.',
  })
  async getDropdownOptions() {
    const data = await this.userService.getDropdownOptions();
    return { success: true, data };
  }

  @Get('next-employee-id')
  @ApiOperation({
    summary: 'Get next employee ID',
    description: 'Generates and returns the next available employee ID in sequence.',
  })
  async getNextEmployeeId() {
    const data = await this.userService.getNextEmployeeId();
    return { success: true, data };
  }

  @Get('me')
  @ApiOperation({
    summary: 'Get current user profile',
    description: 'Retrieves the profile of the currently authenticated user.',
  })
  async getMe(@Request() { user: { id: userId } }: { user: { id: string } }) {
    return await this.userService.findOneOrFail({ where: { id: userId } }, true);
  }

  // Before ':id/id-card', which would otherwise take "me" as an id.
  @Get('me/id-card')
  @ApiOperation({
    summary: 'Get own digital ID card',
    description: 'Every employee can open their own card; no permission needed.',
  })
  async getMyIdCard(@Request() { user: { id: userId } }: { user: { id: string } }) {
    return await this.employeeIdCardService.getIdCard(userId);
  }

  @Get(':id/id-card')
  @RequiredPermission('employee.id-card')
  @ApiOperation({
    summary: "Get an employee's digital ID card",
    description:
      'Includes date of birth and blood group, which the public page does not show. Needs employee.id-card.',
  })
  async getIdCard(@Param('id', ParseUUIDPipe) id: string) {
    return await this.employeeIdCardService.getIdCard(id);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get user by ID',
    description: 'Retrieves a specific user by their unique identifier.',
  })
  async findById(@Param('id') id: string) {
    return await this.userService.findOneOrFail({ where: { id } }, true);
  }

  @Post()
  @RequiredPermission('employee.add')
  @ApiOperation({
    summary: 'Create employee',
    description: 'Creates a new employee with personal details, documents, and salary structure.',
  })
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'profilePicture', maxCount: 1 },
      { name: 'esicDoc', maxCount: 1 },
      { name: 'aadharDoc', maxCount: 1 },
      { name: 'panDoc', maxCount: 1 },
      { name: 'dlDoc', maxCount: 1 },
      { name: 'uanDoc', maxCount: 1 },
      { name: 'passportDoc', maxCount: 1 },
      { name: 'degreeDoc', maxCount: 1 },
      { name: 'offerLetterDoc', maxCount: 1 },
      { name: 'experienceLetterDoc', maxCount: 1 },
    ]),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Create employee with details and documents. Password is auto-generated.',
    schema: {
      type: 'object',
      properties: {
        firstName: { type: 'string', example: 'John' },
        lastName: { type: 'string', example: 'Doe' },
        email: { type: 'string', format: 'email', example: 'john.doe@example.com' },
        contactNumber: { type: 'string', example: '+919876543210' },
        roles: {
          type: 'array',
          items: { type: 'string' },
          example: ['EMPLOYEE'],
          description: 'One or more role names',
        },
        employeeId: {
          type: 'string',
          example: 'EE-0001',
          description: 'Employee ID (format: EE-0000). Auto-generated if not provided.',
        },
        fatherName: { type: 'string', example: 'Robert Doe' },
        emergencyContactNumber: { type: 'string', example: '+919876543211' },
        gender: { type: 'string', example: 'MALE' },
        dateOfBirth: { type: 'string', format: 'date', example: '1990-05-15' },
        bloodGroup: { type: 'string', example: 'O+' },
        houseNumber: { type: 'string', example: '42-A' },
        streetName: { type: 'string', example: 'Baker Street' },
        landmark: { type: 'string', example: 'Near Central Park' },
        city: { type: 'string', example: 'Mumbai' },
        state: { type: 'string', example: 'Maharashtra' },
        pincode: { type: 'string', example: '400001' },
        dateOfJoining: { type: 'string', format: 'date', example: '2024-01-15' },
        previousExperience: { type: 'string', example: '3 years' },
        employeeType: { type: 'string', example: 'PERMANENT' },
        designation: { type: 'string', example: 'DEVELOPER' },
        degree: { type: 'string', example: 'B.TECH' },
        branch: { type: 'string', example: 'COMPUTER_SCIENCE' },
        passoutYear: { type: 'integer', example: 2020 },
        bankHolderName: { type: 'string', example: 'John Doe' },
        accountNumber: { type: 'string', example: '123456789012' },
        bankName: { type: 'string', example: 'State Bank of India' },
        ifscCode: { type: 'string', example: 'SBIN0001234' },
        esicNumber: { type: 'string', example: '12345678901234567' },
        aadharNumber: { type: 'string', example: '123456789012' },
        panNumber: { type: 'string', example: 'ABCDE1234F' },
        dlNumber: { type: 'string', example: 'MH01-2020-1234567' },
        uanNumber: { type: 'string', example: '123456789012' },
        passportNumber: { type: 'string', example: 'A1234567' },
        salary: {
          type: 'object',
          description: 'Salary details (optional)',
          properties: {
            basic: {
              type: 'number',
              example: 25000,
              description: 'Basic salary (required if salary provided)',
            },
            hra: {
              type: 'number',
              example: 10000,
              description: 'House Rent Allowance',
              default: 0,
            },
            conveyanceAllowance: {
              type: 'number',
              example: 1600,
              description: 'Conveyance Allowance',
              default: 0,
            },
            medicalAllowance: {
              type: 'number',
              example: 1250,
              description: 'Medical Allowance',
              default: 0,
            },
            specialAllowance: {
              type: 'number',
              example: 5000,
              description: 'Special Allowance',
              default: 0,
            },
            pfApplicable: {
              type: 'boolean',
              example: true,
              description: 'PF deducted (amounts from the payroll rules)',
              default: true,
            },
          },
        },
        profilePicture: { type: 'string', format: 'binary' },
        esicDoc: { type: 'string', format: 'binary' },
        aadharDoc: { type: 'string', format: 'binary' },
        panDoc: { type: 'string', format: 'binary' },
        dlDoc: { type: 'string', format: 'binary' },
        uanDoc: { type: 'string', format: 'binary' },
        passportDoc: { type: 'string', format: 'binary' },
        degreeDoc: { type: 'string', format: 'binary' },
        offerLetterDoc: { type: 'string', format: 'binary' },
        experienceLetterDoc: { type: 'string', format: 'binary' },
        whatsappOptIn: { type: 'boolean', example: true },
        whatsappNumber: { type: 'string', example: '+919876543210' },
      },
      required: ['firstName', 'lastName', 'email', 'contactNumber', 'roles', 'salary'],
    },
  })
  async createEmployee(
    @Body() createEmployeeDto: CreateEmployeeWithSalaryDto,
    @Request() { user: { id: userId } }: { user: { id: string } },
    @UploadedFiles()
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
  ) {
    return await this.userService.createEmployee(createEmployeeDto, files, userId);
  }

  @Patch(':id')
  @RequiredAnyPermission('employee.edit', 'employee.change-status')
  @ApiOperation({
    summary: 'Update employee',
    description: 'Updates an existing employee with new details and documents.',
  })
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'profilePicture', maxCount: 1 },
      { name: 'esicDoc', maxCount: 1 },
      { name: 'aadharDoc', maxCount: 1 },
      { name: 'panDoc', maxCount: 1 },
      { name: 'dlDoc', maxCount: 1 },
      { name: 'uanDoc', maxCount: 1 },
      { name: 'passportDoc', maxCount: 1 },
      { name: 'degreeDoc', maxCount: 1 },
      { name: 'offerLetterDoc', maxCount: 1 },
      { name: 'experienceLetterDoc', maxCount: 1 },
    ]),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Update employee with details and documents',
    schema: {
      type: 'object',
      properties: {
        firstName: { type: 'string', example: 'John' },
        lastName: { type: 'string', example: 'Doe' },
        email: { type: 'string', format: 'email', example: 'john.doe@example.com' },
        contactNumber: { type: 'string', example: '+919876543210' },
        fatherName: { type: 'string', example: 'Robert Doe' },
        emergencyContactNumber: { type: 'string', example: '+919876543211' },
        gender: { type: 'string', example: 'MALE' },
        dateOfBirth: { type: 'string', format: 'date', example: '1990-05-15' },
        bloodGroup: { type: 'string', example: 'O+' },
        houseNumber: { type: 'string', example: '42-A' },
        streetName: { type: 'string', example: 'Baker Street' },
        landmark: { type: 'string', example: 'Near Central Park' },
        city: { type: 'string', example: 'Mumbai' },
        state: { type: 'string', example: 'Maharashtra' },
        pincode: { type: 'string', example: '400001' },
        dateOfJoining: { type: 'string', format: 'date', example: '2024-01-15' },
        previousExperience: { type: 'string', example: '3 years' },
        employeeType: { type: 'string', example: 'PERMANENT' },
        designation: { type: 'string', example: 'DEVELOPER' },
        degree: { type: 'string', example: 'B.TECH' },
        branch: { type: 'string', example: 'COMPUTER_SCIENCE' },
        passoutYear: { type: 'integer', example: 2020 },
        bankHolderName: { type: 'string', example: 'John Doe' },
        accountNumber: { type: 'string', example: '123456789012' },
        bankName: { type: 'string', example: 'State Bank of India' },
        ifscCode: { type: 'string', example: 'SBIN0001234' },
        esicNumber: { type: 'string', example: '12345678901234567' },
        aadharNumber: { type: 'string', example: '123456789012' },
        panNumber: { type: 'string', example: 'ABCDE1234F' },
        dlNumber: { type: 'string', example: 'MH01-2020-1234567' },
        uanNumber: { type: 'string', example: '123456789012' },
        passportNumber: { type: 'string', example: 'A1234567' },
        status: { type: 'string', example: 'ACTIVE' },
        profilePicture: { type: 'string', format: 'binary' },
        esicDoc: { type: 'string', format: 'binary' },
        aadharDoc: { type: 'string', format: 'binary' },
        panDoc: { type: 'string', format: 'binary' },
        dlDoc: { type: 'string', format: 'binary' },
        uanDoc: { type: 'string', format: 'binary' },
        passportDoc: { type: 'string', format: 'binary' },
        degreeDoc: { type: 'string', format: 'binary' },
        offerLetterDoc: { type: 'string', format: 'binary' },
        experienceLetterDoc: { type: 'string', format: 'binary' },
        whatsappOptIn: { type: 'boolean', example: true },
        whatsappNumber: { type: 'string', example: '+919876543210' },
      },
    },
  })
  async update(
    @Param('id') id: string,
    @Request() { user: { id: userId } }: { user: { id: string } },
    @Body() updatedUser: UpdateUserDto,
    @UploadedFiles()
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
  ) {
    return await this.userService.updateEmployee(id, updatedUser, files, userId);
  }

  @Get(':id/employment-history')
  @RequiredPermission('employee.view-list')
  @ApiOperation({ summary: 'Every time the employee worked here: joined, left, how, rejoined' })
  async employmentHistory(@Param('id', ParseUUIDPipe) id: string) {
    return await this.userService.employmentHistory(id);
  }

  @Post(':id/rejoin')
  @RequiredPermission('employee.change-status')
  @ApiOperation({ summary: 'Bring an archived employee back, from a new joining date' })
  async rejoin(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: userId } }: { user: { id: string } },
    @Body() dto: RejoinEmployeeDto,
  ) {
    return await this.userService.rejoin(id, dto, userId);
  }

  @Post('resend-password-link')
  @RequiredPermission('employee.send-password-link')
  @ApiOperation({
    summary: 'Resend password link',
    description: 'Resends the password reset link to specified users via email.',
  })
  @ApiBody({ type: ResendPasswordLinkDto })
  async resendPasswordLink(@Body() dto: ResendPasswordLinkDto) {
    return await this.userService.resendPasswordLinks(dto);
  }

  @Delete()
  @RequiredPermission('employee.delete')
  @ApiOperation({
    summary: 'Bulk delete users',
    description: 'Deletes multiple users at once based on provided user IDs.',
  })
  @ApiBody({ type: BulkDeleteUserDto })
  async bulkDelete(
    @Request() { user: { id: deletedBy } }: { user: { id: string } },
    @Body() bulkDeleteDto: BulkDeleteUserDto,
  ) {
    return await this.userService.bulkDelete({
      ...bulkDeleteDto,
      deletedBy,
    });
  }

  @Delete(':id')
  @RequiredPermission('employee.delete')
  @ApiOperation({
    summary: 'Delete user',
    description: 'Deletes a specific user by their unique identifier.',
  })
  async delete(@Param('id') id: string, @Request() { user: { id: deletedBy } }: any) {
    return await this.userService.delete(id, deletedBy);
  }
}
