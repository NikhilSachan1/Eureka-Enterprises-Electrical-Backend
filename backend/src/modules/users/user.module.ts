import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from './entities/user.entity';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { SystemUserController } from './system-user.controller';
import { PublicEmployeeController } from './public-employee.controller';
import { EmployeeIdCardService } from './employee-id-card.service';
import { UserRepository } from './user.repository';
import { SharedModule } from '../shared/shared.module';
import { RolesModule } from '../roles/role.module';
import { UserRoleModule } from '../user-roles/user-role.module';
import { ConfigurationsModule } from '../configurations/configuration.module';
import { ConfigSettingsModule } from '../config-settings/config-setting.module';
import { FilesModule } from '../common/file-upload/files.module';
import { UserDocumentModule } from '../user-documents/user-document.module';
import { SalaryStructureModule } from '../salary-structures/salary-structure.module';
import { LeaveBalancesModule } from '../leave-balances/leave-balances.module';
import { EmailModule } from '../common/email/email.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity]),
    SharedModule,
    RolesModule,
    UserRoleModule,
    ConfigurationsModule,
    ConfigSettingsModule,
    FilesModule,
    UserDocumentModule,
    forwardRef(() => SalaryStructureModule),
    LeaveBalancesModule,
    EmailModule,
  ],
  providers: [UserService, UserRepository, EmployeeIdCardService],
  exports: [UserService],
  controllers: [UserController, SystemUserController, PublicEmployeeController],
})
export class UsersModule {}
