import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { EmailChangeToken } from '../../users/email-change-token.entity';

@Injectable()
export class EmailChangeRepository {
  constructor(
    @InjectRepository(EmailChangeToken)
    private readonly tokens: Repository<EmailChangeToken>,
  ) {}

  store(data: Partial<EmailChangeToken>): Promise<EmailChangeToken> {
    return this.tokens.save(this.tokens.create(data));
  }

  findByHash(tokenHash: string): Promise<EmailChangeToken | null> {
    return this.tokens.findOne({ where: { tokenHash } });
  }

  /** Asking again replaces the pending change rather than adding a second. */
  async retireUnusedFor(userId: string): Promise<void> {
    await this.tokens.delete({ userId, usedAt: IsNull() });
  }

  /**
   * Spends a token, atomically (F-02). The condition is in the UPDATE itself,
   * so of two requests racing with the same token exactly one gets `true`.
   * Reading the row and marking it used later let both through.
   */
  async claim(token: EmailChangeToken, at: Date): Promise<boolean> {
    const result = await this.tokens
      .createQueryBuilder()
      .update()
      .set({ usedAt: at })
      .where('id = :id AND used_at IS NULL AND expires_at > :at', { id: token.id, at })
      .execute();
    return (result.affected ?? 0) === 1;
  }
}
