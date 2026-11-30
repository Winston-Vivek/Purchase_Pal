import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { DashboardService } from '../dashboard/dashboard.service';
import { MAILER, Mailer } from '../common/mail/mail.interface';
import { ReminderLine, deadlineDigest } from '../common/mail/templates';
import { UserRepository } from '../repositories/user/user.repository';
import { User } from '../users/user.entity';
import { SentReminder } from './sent-reminder.entity';

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly users: UserRepository,
    private readonly dashboard: DashboardService,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /**
   * BR-16. One digest per user, for the deadlines that have reached their own
   * alert windows and have not been sent before.
   *
   * Reuses the dashboard's resolution rather than querying again, so the email
   * and the screen can never disagree about what needs attention — which they
   * would, eventually, if the rules were written twice.
   */
  async sendDue(): Promise<{ users: number; reminders: number }> {
    const base = this.config.getOrThrow<string>('APP_URL');
    let notified = 0;
    let reminders = 0;

    for (const user of await this.users.all()) {
      // Checked before any work: someone who opted out should not even have
      // a row written about them.
      if (!user.emailReminders) continue;

      // One user's failure must not cost everyone after them their reminders.
      try {
        const sent = await this.remindOne(user, base);
        if (sent > 0) {
          notified += 1;
          reminders += sent;
        }
      } catch (error) {
        this.logger.error(
          `Reminders for user ${user.id} failed: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }

    this.logger.log(`Reminders: ${reminders} deadline(s) to ${notified} user(s)`);
    return { users: notified, reminders };
  }

  /**
   * Claims and sends one user's digest. Returns how many deadlines went out.
   *
   * The claim rows are written before sending, so two overlapping runs can
   * never both email the same deadline. If the send then fails, the claims
   * are released, so the next run tries again (F-03). Before this, a failed
   * send left the rows in place and the reminder was lost for good.
   */
  private async remindOne(user: User, base: string): Promise<number> {
    const summary = await this.dashboard.summarise(user);
    const lines: ReminderLine[] = [];
    const claimed: string[] = [];

    for (const item of summary.needsAction) {
      const id = await this.claim(user.id, item.purchaseId, item.kind, item.date);
      if (id === null) continue;

      claimed.push(id);
      lines.push({
        productName: item.productName,
        summary: describe(item.kind, item.daysLeft),
        url: `${base}/purchases/${item.purchaseId}`,
      });
    }

    if (lines.length === 0) return 0;

    let delivered = false;
    try {
      delivered = await this.mailer.send(deadlineDigest(user.email, lines));
    } finally {
      if (!delivered) await this.release(claimed);
    }
    if (!delivered) {
      this.logger.warn(`Digest to user ${user.id} not delivered; will retry next run`);
      return 0;
    }
    return lines.length;
  }

  /** Gives claims back, so a reminder that was not delivered is sent next time. */
  private async release(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.dataSource
      .getRepository(SentReminder)
      .query(`DELETE FROM sent_reminders WHERE id = ANY($1::uuid[])`, [ids]);
  }

  /**
   * Takes ownership of one reminder, or reports that someone already has.
   *
   * The insert is the check. `ON CONFLICT DO NOTHING` means two runs racing
   * each other cannot both win, which a read-then-write could.
   */
  private async claim(
    userId: string,
    purchaseId: string,
    kind: string,
    deadlineDate: string,
  ): Promise<string | null> {
    const inserted: { id: string }[] = await this.dataSource.getRepository(SentReminder).query(
      `INSERT INTO sent_reminders (user_id, purchase_id, kind, deadline_date)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, purchase_id, kind, deadline_date) DO NOTHING
         RETURNING id`,
      [userId, purchaseId, kind, deadlineDate],
    );

    return inserted[0]?.id ?? null;
  }
}

/** The words the badge would use, so an email and the app describe the same
 *  deadline the same way. */
function describe(kind: string, daysLeft: number): string {
  const days = `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`;

  if (kind === 'RETURN') {
    return daysLeft === 0 ? 'Return closes today' : `Return closes in ${days}`;
  }
  if (kind === 'WARRANTY') {
    return daysLeft === 0 ? 'Warranty ends today' : `Warranty ends in ${days}`;
  }
  return daysLeft === 0 ? 'Service due today' : `Service due in ${days}`;
}
