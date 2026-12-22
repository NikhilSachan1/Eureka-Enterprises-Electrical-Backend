import * as path from 'path';
import { DataSourceOptions } from 'typeorm';
import { Environments } from '../../../env-configs';
import { ENVIRONMENT_CONFIG } from './constants/constants';
import { ensureDatabaseTunnel } from '../ssh-tunnel/ssh-tunnel';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import { RoleEntity } from 'src/modules/roles/entities/role.entity';
import { UserRoleEntity } from 'src/modules/user-roles/entities/user-role.entity';
import { ConfigSettingEntity } from 'src/modules/config-settings/entities/config-setting.entity';
import { ConfigurationEntity } from 'src/modules/configurations/entities/configuration.entity';
import { RolePermissionEntity } from 'src/modules/role-permissions/entities/role-permission.entity';
import { PermissionEntity } from 'src/modules/permissions/entities/permission.entity';
import { UserPermissionEntity } from 'src/modules/user-permissions/entities/user-permission.entity';
import { AttendanceEntity } from 'src/modules/attendance/entities/attendance.entity';
import { LeaveApplicationsEntity } from 'src/modules/leave-applications/entities/leave-application.entity';
import { LeaveBalanceEntity } from 'src/modules/leave-balances/entities/leave-balance.entity';
import { LeaveLedgerEntryEntity } from 'src/modules/leave-balances/entities/leave-ledger-entry.entity';
import { ExpenseTrackerEntity } from 'src/modules/expense-tracker/entities/expense-tracker.entity';
import { ExpenseFilesEntity } from 'src/modules/expense-files/entities/expense-files.entity';
import { CardsEntity } from 'src/modules/cards/entities/card.entity';
import { PetroCardWalletRechargeEntity } from 'src/modules/petro-card-wallet/entities/petro-card-wallet-recharge.entity';
import { VehicleFileEntity } from 'src/modules/vehicle-files/entities/vehicle-file.entity';
import { VehicleEventEntity } from 'src/modules/vehicle-events/entities/vehicle-event.entity';
import { VehicleMasterEntity } from 'src/modules/vehicle-masters/entities/vehicle-master.entity';
import { VehicleVersionEntity } from 'src/modules/vehicle-versions/entities/vehicle-versions.entity';
import { UserDocumentEntity } from 'src/modules/user-documents/entities/user-document.entity';
import { FuelExpenseEntity } from 'src/modules/fuel-expense/entities/fuel-expense.entity';
import { FuelExpenseFilesEntity } from 'src/modules/fuel-expense-files/entities/fuel-expense-files.entity';
import { AssetMasterEntity } from 'src/modules/asset-masters/entities/asset-master.entity';
import { AssetVersionEntity } from 'src/modules/asset-versions/entities/asset-versions.entity';
import { AssetFileEntity } from 'src/modules/asset-files/entities/asset-file.entity';
import { AssetEventEntity } from 'src/modules/asset-events/entities/asset-event.entity';
import { AnnouncementEntity } from 'src/modules/announcements/entities/announcement.entity';
import { AnnouncementTargetEntity } from 'src/modules/announcements/entities/announcement-target.entity';
import { UserAnnouncementAckEntity } from 'src/modules/announcements/entities/user-announcement-ack.entity';
import { VehicleServiceEntity } from 'src/modules/vehicle-services/entities/vehicle-service.entity';
import { VehicleServiceFileEntity } from 'src/modules/vehicle-service-files/entities/vehicle-service-file.entity';
import { SalaryStructureEntity } from 'src/modules/salary-structures/entities/salary-structure.entity';
import { SalaryChangeLogEntity } from 'src/modules/salary-change-logs/entities/salary-change-log.entity';
import { PayrollEntity } from 'src/modules/payroll/entities/payroll.entity';
import { PayrollStatusLogEntity } from 'src/modules/payroll/entities/payroll-status-log.entity';
import { CronLogEntity } from 'src/modules/cron-logs/entities/cron-log.entity';
import { RequestAuditLogEntity } from 'src/modules/audit-logs/entities/request-audit-log.entity';
import { EntityAuditLogEntity } from 'src/modules/audit-logs/entities/entity-audit-log.entity';
import { RefreshTokenEntity } from 'src/modules/auth/entities/refresh-token.entity';
import { CommunicationLogEntity } from 'src/modules/common/communication-logs/entities/communication-log.entity';
import { CompanyEntity } from 'src/modules/companies/entities/company.entity';
import { SiteAllocationEntity } from 'src/modules/site-allocations/entities/site-allocation.entity';
import { DriverAssignmentEntity } from 'src/modules/driver-assignments/entities/driver-assignment.entity';
import { SiteDocumentEntity } from 'src/modules/site-documents/entities/site-document.entity';
import { VehicleLogEntity } from 'src/modules/vehicle-logs/entities/vehicle-log.entity';
import { VehicleLogFileEntity } from 'src/modules/vehicle-logs/entities/vehicle-log-file.entity';
import { SiteEntity } from 'src/modules/sites/entities/site.entity';
import { SiteStatusHistoryEntity } from 'src/modules/sites/entities/site-status-history.entity';
import { SiteContractorEntity } from 'src/modules/sites/entities/site-contractor.entity';
import { ContractorEntity } from 'src/modules/contractors/entities/contractor.entity';
import { DailyStatusReportEntity } from 'src/modules/daily-status-reports/entities/daily-status-report.entity';
import { DsrEditHistoryEntity } from 'src/modules/daily-status-reports/entities/dsr-edit-history.entity';
import { DsrFileEntity } from 'src/modules/daily-status-reports/entities/dsr-file.entity';
import { OrgFileNodeEntity } from 'src/modules/org-files/entities/org-file-node.entity';
// Financial module entities (Phase 2-4)
import { VendorEntity } from 'src/modules/vendors/entities/vendor.entity';
import { SiteVendorEntity } from 'src/modules/site-vendors/entities/site-vendor.entity';
import { PurchaseOrderEntity } from 'src/modules/purchase-orders/entities/purchase-order.entity';
import { PoItemEntity } from 'src/modules/purchase-orders/entities/po-item.entity';
import { PoItemMasterEntity } from 'src/modules/purchase-orders/entities/po-item-master.entity';
import { PoDefaultItemEntity } from 'src/modules/purchase-orders/entities/po-default-item.entity';
import { PaymentRequestEntity } from 'src/modules/payment-requests/entities/payment-request.entity';
import { JmcEntity } from 'src/modules/jmc/entities/jmc.entity';
import { JmcItemEntity } from 'src/modules/jmc/entities/jmc-item.entity';
import { JmcItemMasterEntity } from 'src/modules/jmc/entities/jmc-item-master.entity';
import { SiteReportEntity } from 'src/modules/site-reports/entities/site-report.entity';
import { SiteInvoiceEntity } from 'src/modules/site-invoices/entities/site-invoice.entity';
import { BookPaymentEntity } from 'src/modules/book-payments/entities/book-payment.entity';
import { AdvancePaymentEntity } from 'src/modules/advance-payments/entities/advance-payment.entity';
import { AdvanceSettlementEntity } from 'src/modules/advance-payments/entities/advance-settlement.entity';
import { AdvanceLossEntity } from 'src/modules/advance-payments/entities/advance-loss.entity';
import { BankTransferEntity } from 'src/modules/bank-transfers/entities/bank-transfer.entity';
import { PaymentSheetEntity } from 'src/modules/payment-sheets/entities/payment-sheet.entity';
import { PaymentSheetItemEntity } from 'src/modules/payment-sheets/entities/payment-sheet-item.entity';
import { PaymentSheetItemBookPaymentEntity } from 'src/modules/payment-sheets/entities/payment-sheet-item-book-payment.entity';
import { PaymentSheetItemHistoryEntity } from 'src/modules/payment-sheets/entities/payment-sheet-item-history.entity';
import { PaymentSheetStageLogEntity } from 'src/modules/payment-sheets/entities/payment-sheet-stage-log.entity';
import { PaymentSheetItemVerificationEntity } from 'src/modules/payment-sheets/entities/payment-sheet-item-verification.entity';
import { CompanyBankAccountEntity } from 'src/modules/company-bank-accounts/entities/company-bank-account.entity';
import { PaymentAdviceEntity } from 'src/modules/payment-advices/entities/payment-advice.entity';
import { PaymentAdviceSequenceEntity } from 'src/modules/payment-advices/entities/payment-advice-sequence.entity';
import { PaymentAdviceEmailLogEntity } from 'src/modules/payment-advices/entities/payment-advice-email-log.entity';
import { DebitNoteEntity } from 'src/modules/debit-credit-notes/entities/debit-note.entity';
import { CreditNoteEntity } from 'src/modules/debit-credit-notes/entities/credit-note.entity';
import { GstRegisterEntryEntity } from 'src/modules/gst/entities/gst-register-entry.entity';
import { GstPaymentAdviceSequenceEntity } from 'src/modules/gst/entities/gst-payment-advice-sequence.entity';
import { GstPaymentEntity } from 'src/modules/gst/entities/gst-payment.entity';
import { TdsRegisterEntryEntity } from 'src/modules/tds/entities/tds-register-entry.entity';
import { TdsPaymentEntity } from 'src/modules/tds/entities/tds-payment.entity';
import { UserModuleDelegationEntity } from 'src/modules/user-delegations/entities/user-module-delegation.entity';
import { NotificationEntity } from 'src/modules/notifications/entities/notification.entity';
import { UserDeviceEntity } from 'src/modules/notifications/entities/user-device.entity';
import { JobOpeningEntity } from 'src/modules/job-openings/entities/job-opening.entity';
import { CandidateEntity } from 'src/modules/candidates/entities/candidate.entity';
import { CandidateProfileEntity } from 'src/modules/candidates/entities/candidate-profile.entity';
import { CandidateDocumentEntity } from 'src/modules/candidates/entities/candidate-document.entity';
import { JobApplicationEntity } from 'src/modules/job-applications/entities/job-application.entity';
import { JobApplicationEventEntity } from 'src/modules/job-applications/entities/job-application-event.entity';
import { JobApplicationSkipEntity } from 'src/modules/job-applications/entities/job-application-skip.entity';
import { McqQuestionEntity } from 'src/modules/mcq/entities/mcq-question.entity';
import { ApplicationTestEntity } from 'src/modules/mcq/entities/application-test.entity';
import { ApplicationInterviewEntity } from 'src/modules/interviews/entities/application-interview.entity';
import { ApplicationOfferEntity } from 'src/modules/offers/entities/application-offer.entity';
import { ApplicationJoiningEntity } from 'src/modules/joinings/entities/application-joining.entity';
import { ResignationEntity } from 'src/modules/resignations/entities/resignation.entity';
import { FinalSettlementEntity } from 'src/modules/final-settlements/entities/final-settlement.entity';
import { CompanyPolicyEntity } from 'src/modules/company-policies/entities/company-policy.entity';
import { CompanyPolicyVersionEntity } from 'src/modules/company-policies/entities/company-policy-version.entity';

export class ConfigService {
  static getValue(key: string) {
    return process.env[key];
  }

  static getIntValue(key: string): number {
    return parseInt(this.getValue(key));
  }

  static isProduction() {
    return this.getValue(Environments.APP_ENVIRONMENT) === ENVIRONMENT_CONFIG.PRODUCTION;
  }

  /** True only for local development (APP_ENVIRONMENT=LOCAL). */
  static isLocal() {
    return Environments.APP_ENVIRONMENT === ENVIRONMENT_CONFIG.LOCAL;
  }

  /**
   * Resolves the ORM config, opening the SSH tunnel first when running LOCAL
   * (and DATABASE_SSH_TUNNEL is enabled) so TypeORM connects to the local
   * forwarded port. Deployed environments are inside the VPC and connect
   * directly, so the tunnel is never opened for them.
   */
  static async resolveOrmConfig(
    connectionName = 'default',
    migrationsRun = false,
  ): Promise<DataSourceOptions> {
    const tunnel = this.isLocal() ? await ensureDatabaseTunnel() : null;

    return this.getOrmConfig(
      connectionName,
      migrationsRun,
      tunnel ? { host: tunnel.host, port: tunnel.port } : undefined,
    );
  }

  static getOrmConfig(
    connectionName = 'default',
    migrationsRun = false,
    overrides?: { host?: string; port?: number },
  ): DataSourceOptions {
    const migrationDir = path.join(__dirname, '../../migration/*.{js,ts}');
    const config: DataSourceOptions = {
      name: connectionName,
      type: 'postgres',
      host: overrides?.host ?? Environments.DATABASE_HOST,
      port: overrides?.port ?? Environments.DATABASE_PORT,
      username: Environments.DATABASE_USERNAME,
      password: Environments.DATABASE_PASSWORD,
      database: Environments.DATABASE_NAME,
      // Every SQL statement was being printed on every environment — by far the largest share of
      // the log volume on UAT and production. Locally it stays on because that is where it helps.
      logging: this.isLocal() ? true : ['error', 'warn', 'migration'],
      migrationsRun,
      // Connection pool settings for remote database stability
      extra: {
        max: 20, // Maximum connections in pool
        min: 5, // Minimum connections to keep
        idleTimeoutMillis: 30000, // Close idle connections after 30s
        connectionTimeoutMillis: 10000, // Timeout for new connections (10s)
        keepAlive: true, // Keep connections alive
        keepAliveInitialDelayMillis: 10000, // Start keepalive after 10s
      },
      entities: [
        UserEntity,
        RoleEntity,
        UserRoleEntity,
        ConfigurationEntity,
        ConfigSettingEntity,
        PermissionEntity,
        RolePermissionEntity,
        UserPermissionEntity,
        AttendanceEntity,
        LeaveApplicationsEntity,
        LeaveBalanceEntity,
        LeaveLedgerEntryEntity,
        ExpenseTrackerEntity,
        ExpenseFilesEntity,
        CardsEntity,
        PetroCardWalletRechargeEntity,
        VehicleMasterEntity,
        VehicleVersionEntity,
        VehicleFileEntity,
        VehicleEventEntity,
        UserDocumentEntity,
        FuelExpenseEntity,
        FuelExpenseFilesEntity,
        AssetMasterEntity,
        AssetVersionEntity,
        AssetFileEntity,
        AssetEventEntity,
        AnnouncementEntity,
        AnnouncementTargetEntity,
        UserAnnouncementAckEntity,
        VehicleServiceEntity,
        VehicleServiceFileEntity,
        SalaryStructureEntity,
        SalaryChangeLogEntity,
        PayrollEntity,
        PayrollStatusLogEntity,
        CronLogEntity,
        RequestAuditLogEntity,
        EntityAuditLogEntity,
        RefreshTokenEntity,
        CommunicationLogEntity,
        CompanyEntity,
        SiteAllocationEntity,
        DriverAssignmentEntity,
        SiteDocumentEntity,
        VehicleLogEntity,
        VehicleLogFileEntity,
        SiteEntity,
        SiteStatusHistoryEntity,
        SiteContractorEntity,
        ContractorEntity,
        DailyStatusReportEntity,
        DsrEditHistoryEntity,
        DsrFileEntity,
        OrgFileNodeEntity,
        // Financial module entities (Phase 2-4)
        VendorEntity,
        SiteVendorEntity,
        PurchaseOrderEntity,
        PoItemEntity,
        PoItemMasterEntity,
        PoDefaultItemEntity,
        PaymentRequestEntity,
        JmcEntity,
        JmcItemEntity,
        JmcItemMasterEntity,
        SiteReportEntity,
        SiteInvoiceEntity,
        BookPaymentEntity,
        AdvancePaymentEntity,
        AdvanceSettlementEntity,
        AdvanceLossEntity,
        BankTransferEntity,
        PaymentSheetEntity,
        PaymentSheetItemEntity,
        PaymentSheetItemBookPaymentEntity,
        PaymentSheetItemHistoryEntity,
        PaymentSheetStageLogEntity,
        PaymentSheetItemVerificationEntity,
        CompanyBankAccountEntity,
        PaymentAdviceEntity,
        PaymentAdviceSequenceEntity,
        PaymentAdviceEmailLogEntity,
        DebitNoteEntity,
        CreditNoteEntity,
        GstRegisterEntryEntity,
        GstPaymentAdviceSequenceEntity,
        GstPaymentEntity,
        TdsRegisterEntryEntity,
        TdsPaymentEntity,
        UserModuleDelegationEntity,
        NotificationEntity,
        JobOpeningEntity,
        CandidateEntity,
        CandidateProfileEntity,
        CandidateDocumentEntity,
        JobApplicationEntity,
        JobApplicationEventEntity,
        JobApplicationSkipEntity,
        McqQuestionEntity,
        ApplicationTestEntity,
        ApplicationInterviewEntity,
        ApplicationOfferEntity,
        ApplicationJoiningEntity,
        ResignationEntity,
        FinalSettlementEntity,
        CompanyPolicyEntity,
        CompanyPolicyVersionEntity,
        UserDeviceEntity,
      ],
      migrations: [migrationDir],
      synchronize: false,
    };

    if (Environments.DATABASE_SSL) {
      (config as any).ssl = {
        rejectUnauthorized: false,
      };
    }

    return config;
  }
}
