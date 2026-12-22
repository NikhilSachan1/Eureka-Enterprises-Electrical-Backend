import { UsersModule } from 'src/modules/users/user.module';
import { AuthModule } from 'src/modules/auth/auth.module';
import { Module, Scope } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { HttpErrorFilter } from 'src/utils/custom-error-filter/error.filter';
import { RequestInterceptor } from 'src/utils/middleware/request.interceptor';
import { ResponseInterceptor } from 'src/utils/middleware/response.interceptor';
import { AuthGuard } from 'src/modules/auth/guards/auth.guard';
import { HeaderValidationGuard } from 'src/modules/auth/guards/header-validation.guard';
import { RolesGuard } from 'src/modules/auth/guards/roles.guard';
import { AppConfigModule } from 'src/utils/config/config.module';
import { CustomLoggerModule } from 'src/utils/custom-logger/custom-logger.module';
import { SharedModule } from 'src/modules/shared/shared.module';
import { FilesModule } from 'src/modules/common/file-upload/files.module';
import { RolesModule } from 'src/modules/roles/role.module';
import { ConfigurationsModule } from 'src/modules/configurations/configuration.module';
import { ConfigSettingsModule } from 'src/modules/config-settings/config-setting.module';
import { PermissionsModule } from 'src/modules/permissions/permission.module';
import { RolePermissionsModule } from 'src/modules/role-permissions/role-permission.module';
import { UserPermissionsModule } from 'src/modules/user-permissions/user-permission.module';
import { AttendanceModule } from 'src/modules/attendance/attendance.module';
import { SchedulerModule } from 'src/modules/scheduler/scheduler.module';
import { LeaveBalancesModule } from 'src/modules/leave-balances/leave-balances.module';
import { LeaveApplicationsModule } from 'src/modules/leave-applications/leave-applications.module';
import { ExpenseTrackerModule } from 'src/modules/expense-tracker/expense-tracker.module';
import { CardsModule } from 'src/modules/cards/cards.module';
import { PetroCardWalletModule } from 'src/modules/petro-card-wallet/petro-card-wallet.module';
import { VehicleMastersModule } from 'src/modules/vehicle-masters/vehicle-masters.module';
import { VehicleEventsModule } from 'src/modules/vehicle-events/vehicle-events.module';
import { VehicleVersionsModule } from 'src/modules/vehicle-versions/vehicle-versions.module';
import { VehicleFilesModule } from 'src/modules/vehicle-files/vehicle-files.module';
import { AssetMastersModule } from 'src/modules/asset-masters/asset-masters.module';
import { AssetEventsModule } from 'src/modules/asset-events/asset-events.module';
import { AssetVersionsModule } from 'src/modules/asset-versions/asset-versions.module';
import { AssetFilesModule } from 'src/modules/asset-files/asset-files.module';
import { FuelExpenseModule } from 'src/modules/fuel-expense/fuel-expense.module';
import { AnnouncementsModule } from 'src/modules/announcements/announcement.module';
import { VehicleServicesModule } from 'src/modules/vehicle-services/vehicle-services.module';
import { VehicleServiceFilesModule } from 'src/modules/vehicle-service-files/vehicle-service-files.module';
import { SalaryStructureModule } from 'src/modules/salary-structures/salary-structure.module';
import { PayrollModule } from 'src/modules/payroll/payroll.module';
import { DateTimeModule } from 'src/utils/datetime';
import { TimezoneInterceptor } from 'src/utils/middleware/timezone.interceptor';
import { CronLogModule } from 'src/modules/cron-logs/cron-log.module';
import { CronTriggerModule } from 'src/modules/cron-trigger/cron-trigger.module';
import { AuditLogModule } from 'src/modules/audit-logs/audit-log.module';
import { RequestAuditInterceptor } from 'src/modules/audit-logs/interceptors/request-audit.interceptor';
import { CommunicationLogModule } from 'src/modules/common/communication-logs/communication-log.module';
import { WhatsAppModule } from 'src/modules/common/whatsapp/whatsapp.module';
import { DashboardModule } from 'src/modules/dashboard/dashboard.module';
import { UserDelegationModule } from 'src/modules/user-delegations/user-delegation.module';
import { NotificationModule } from 'src/modules/notifications/notification.module';
import { CompanyModule } from 'src/modules/companies/company.module';
import { ContractorModule } from 'src/modules/contractors/contractor.module';
import { SiteModule } from 'src/modules/sites/site.module';
import { SiteAllocationModule } from 'src/modules/site-allocations/site-allocation.module';
import { SiteDocumentModule } from 'src/modules/site-documents/site-document.module';
import { DsrModule } from 'src/modules/daily-status-reports/dsr.module';
import { VehicleLogsModule } from 'src/modules/vehicle-logs/vehicle-logs.module';
import { AnalyticsModule } from 'src/modules/analytics/analytics.module';
import { OrgFilesModule } from 'src/modules/org-files/org-files.module';
// Financial modules (Phase 2-4)
import { VendorModule } from 'src/modules/vendors/vendor.module';
import { SiteVendorModule } from 'src/modules/site-vendors/site-vendor.module';
import { PurchaseOrderModule } from 'src/modules/purchase-orders/purchase-order.module';
import { JmcModule } from 'src/modules/jmc/jmc.module';
import { SiteReportModule } from 'src/modules/site-reports/site-report.module';
import { SiteInvoiceModule } from 'src/modules/site-invoices/site-invoice.module';
import { BookPaymentModule } from 'src/modules/book-payments/book-payment.module';
import { AdvancePaymentModule } from 'src/modules/advance-payments/advance-payment.module';
import { PaymentRequestModule } from 'src/modules/payment-requests/payment-request.module';
import { BankTransferModule } from 'src/modules/bank-transfers/bank-transfer.module';
import { PaymentSheetModule } from 'src/modules/payment-sheets/payment-sheet.module';
import { CompanyBankAccountModule } from 'src/modules/company-bank-accounts/company-bank-account.module';
import { PaymentAdviceModule } from 'src/modules/payment-advices/payment-advice.module';
import { NoteModule } from 'src/modules/debit-credit-notes/note.module';
import { GstModule } from 'src/modules/gst/gst.module';
import { TdsModule } from 'src/modules/tds/tds.module';
import { BillingModule } from 'src/modules/billing/billing.module';
import { DocumentStatusModule } from 'src/modules/document-status/document-status.module';
import { PublicInfoModule } from 'src/modules/public-info/public-info.module';
import { JobOpeningModule } from 'src/modules/job-openings/job-opening.module';
import { CandidateModule } from 'src/modules/candidates/candidate.module';
import { JobApplicationModule } from 'src/modules/job-applications/job-application.module';
import { McqModule } from 'src/modules/mcq/mcq.module';
import { InterviewModule } from 'src/modules/interviews/interview.module';
import { OfferModule } from 'src/modules/offers/offer.module';
import { JoiningModule } from 'src/modules/joinings/joining.module';
import { ResignationModule } from 'src/modules/resignations/resignation.module';
import { FinalSettlementModule } from 'src/modules/final-settlements/final-settlement.module';
import { CompanyPolicyModule } from 'src/modules/company-policies/company-policy.module';
import { DataSyncModule } from 'src/modules/data-sync/data-sync.module';

@Module({
  imports: [
    // Serve the docs folder as static files so anyone can browse
    // the API documentation and test report without any auth.
    //   http://<server>/docs/api-documentation.html
    //   http://<server>/docs/e2e-test-report.html
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', '..', '..', 'docs'),
      serveRoot: '/docs',
      serveStaticOptions: { index: false },
    }),
    UsersModule,
    AuthModule,
    AppConfigModule,
    CustomLoggerModule,
    SharedModule,
    FilesModule,
    RolesModule,
    ConfigurationsModule,
    ConfigSettingsModule,
    PermissionsModule,
    RolePermissionsModule,
    UserPermissionsModule,
    AttendanceModule,
    LeaveApplicationsModule,
    LeaveBalancesModule,
    ExpenseTrackerModule,
    CardsModule,
    PetroCardWalletModule,
    VehicleMastersModule,
    VehicleVersionsModule,
    VehicleEventsModule,
    VehicleFilesModule,
    AssetMastersModule,
    AssetVersionsModule,
    AssetEventsModule,
    AssetFilesModule,
    FuelExpenseModule,
    AnnouncementsModule,
    VehicleServicesModule,
    VehicleServiceFilesModule,
    SalaryStructureModule,
    PayrollModule,
    ScheduleModule.forRoot(),
    SchedulerModule,
    DateTimeModule,
    CronLogModule,
    CronTriggerModule,
    AuditLogModule,
    CommunicationLogModule,
    WhatsAppModule,
    DashboardModule,
    UserDelegationModule,
    NotificationModule,
    CompanyModule,
    ContractorModule,
    SiteModule,
    SiteAllocationModule,
    SiteDocumentModule,
    DsrModule,
    VehicleLogsModule,
    AnalyticsModule,
    OrgFilesModule,
    // Financial modules (Phase 2-4)
    VendorModule,
    SiteVendorModule,
    PurchaseOrderModule,
    JmcModule,
    SiteReportModule,
    SiteInvoiceModule,
    BookPaymentModule,
    AdvancePaymentModule,
    PaymentRequestModule,
    BankTransferModule,
    PaymentSheetModule,
    CompanyBankAccountModule,
    PaymentAdviceModule,
    NoteModule,
    GstModule,
    TdsModule,
    BillingModule,
    DocumentStatusModule,
    PublicInfoModule,
    JobOpeningModule,
    CandidateModule,
    JobApplicationModule,
    McqModule,
    InterviewModule,
    OfferModule,
    JoiningModule,
    ResignationModule,
    FinalSettlementModule,
    CompanyPolicyModule,
    DataSyncModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_INTERCEPTOR,
      scope: Scope.REQUEST,
      useClass: RequestInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TimezoneInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestAuditInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: HttpErrorFilter,
    },
    {
      provide: APP_GUARD,
      useClass: HeaderValidationGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    Reflector,
  ],
})
export class AppModule {
  // constructor() {
  //   this.runMigrations();
  // }
  // configure(consumer: MiddlewareConsumer) {
  //   consumer.apply(LoggerMiddleware).forRoutes('*');
  // }
  // async runMigrations() {
  //   const options = ConfigService.getOrmConfig('migration_connection', true);
  //   const connection = new DataSource(options);
  //   await connection.initialize();
  //   try {
  //     await connection.runMigrations();
  //   } catch (error) {
  //     Logger.log(JSON.stringify(error));
  //   } finally {
  //     await connection.destroy();
  //   }
  // }
}
