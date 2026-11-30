import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PurchasesModule } from '../purchases/purchases.module';
import { AttachmentsController } from './attachments.controller';
import {
  ATTACHMENT_LIMITS,
  AttachmentLimits,
  AttachmentsService,
  MAX_FILES_PER_PURCHASE,
} from './attachments.service';

@Module({
  imports: [PurchasesModule],
  controllers: [AttachmentsController],
  providers: [
    AttachmentsService,
    {
      provide: ATTACHMENT_LIMITS,
      inject: [ConfigService],
      useFactory: (config: ConfigService): AttachmentLimits => ({
        perPurchase: MAX_FILES_PER_PURCHASE,
        userBytes: config.getOrThrow<number>('RECEIPT_QUOTA_MB') * 1024 * 1024,
      }),
    },
  ],
  exports: [AttachmentsService],
})
export class AttachmentsModule {}
