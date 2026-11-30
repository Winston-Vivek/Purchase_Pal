import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { DataSource } from 'typeorm';
import { isAcceptableUpload } from '../common/files/file-signature';
import { ErrorCode } from '../common/errors/error-codes';
import { STORAGE, Storage } from '../common/storage/storage.interface';
import { AttachmentRepository } from '../repositories/attachment/attachment.repository';
import { PurchasesService } from '../purchases/purchases.service';
import { User } from '../users/user.entity';
import { Attachment } from './attachment.entity';

/** BR-10. Five is the cap per purchase; the size cap is enforced by multer
 *  before the bytes ever reach this service. */
export const MAX_FILES_PER_PURCHASE = 5;

/** Injection token for the receipt limits, so a test can make the quota small. */
export const ATTACHMENT_LIMITS = Symbol('ATTACHMENT_LIMITS');

export interface AttachmentLimits {
  /** Receipts per purchase (BR-10). */
  perPurchase: number;
  /** Total receipt bytes one user may store (F-15). */
  userBytes: number;
}

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly attachments: AttachmentRepository,
    private readonly purchases: PurchasesService,
    private readonly dataSource: DataSource,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(ATTACHMENT_LIMITS) private readonly limits: AttachmentLimits,
  ) {}

  async upload(user: User, purchaseId: string, file: Express.Multer.File): Promise<Attachment> {
    // Ownership first: B must not learn anything about A's purchase, not even
    // whether its receipt slots are full.
    await this.purchases.findOwned(user, purchaseId);

    if (!isAcceptableUpload(file.mimetype, file.buffer)) {
      throw new UnsupportedMediaTypeException('Upload a PDF, JPEG, PNG or WEBP file');
    }

    // F-15. The checks and the insert happen in one transaction that holds
    // a lock on the user's row, so parallel uploads queue up instead of all
    // reading the same "fewer than five" and all succeeding. Locking the
    // user, not the purchase, also keeps the per-user quota exact.
    let storageKey: string | null = null;
    try {
      return await this.dataSource.transaction(async (manager) => {
        await manager.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);

        const [usage] = await manager.query<{ files: number; bytes: number }[]>(
          `SELECT
             count(*) FILTER (WHERE a.purchase_id = $2)::int AS files,
             coalesce(sum(a.file_size), 0)::bigint::float8 AS bytes
           FROM attachments a
           JOIN purchases p ON p.id = a.purchase_id
           WHERE p.user_id = $1`,
          [user.id, purchaseId],
        );
        const files = usage?.files ?? 0;
        const bytes = usage?.bytes ?? 0;

        if (files >= this.limits.perPurchase) {
          throw new BadRequestException({
            code: ErrorCode.VALIDATION_ERROR,
            message: `A purchase can have at most ${this.limits.perPurchase} receipts`,
            fields: { file: `Delete one first — this purchase already has ${files}` },
          });
        }

        if (bytes + file.size > this.limits.userBytes) {
          const mb = Math.floor(this.limits.userBytes / (1024 * 1024));
          throw new BadRequestException({
            code: ErrorCode.VALIDATION_ERROR,
            message: `Your receipt storage is full (${mb} MB). Delete a receipt to add another.`,
            fields: { file: 'Your receipt storage is full' },
          });
        }

        // Nothing touches the disk until the checks above have passed.
        storageKey = await this.storage.save(file.buffer);

        return manager.save(
          manager.create(Attachment, {
            purchaseId,
            storageKey,
            fileName: file.originalname,
            mimeType: file.mimetype,
            fileSize: file.size,
          }),
        );
      });
    } catch (error) {
      // The row did not commit, so the file is orphaned: remove it.
      if (storageKey !== null) await this.storage.remove(storageKey).catch(() => undefined);
      throw error;
    }
  }

  async findOwned(user: User, attachmentId: string): Promise<Attachment> {
    const attachment = await this.attachments.findOwned(user.id, attachmentId);
    if (!attachment) throw new NotFoundException('Receipt not found');
    return attachment;
  }

  async openStream(
    user: User,
    attachmentId: string,
  ): Promise<{ attachment: Attachment; stream: Readable }> {
    const attachment = await this.findOwned(user, attachmentId);
    return { attachment, stream: this.storage.createReadStream(attachment.storageKey) };
  }

  async remove(user: User, attachmentId: string): Promise<void> {
    const attachment = await this.findOwned(user, attachmentId);

    // Row first: if the unlink fails we are left with an unreferenced file,
    // which is harmless. The reverse would leave a row pointing at nothing.
    await this.attachments.remove(attachment);
    await this.storage.remove(attachment.storageKey);
  }
}
