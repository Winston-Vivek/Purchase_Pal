import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * F-14. The ids of tokens that logout has ended before their expiry.
 *
 * Checked by JwtAuthGuard on every request. Plain SQL over one two-column
 * table: there is nothing here an entity would add.
 */
@Injectable()
export class RevokedTokensService {
  constructor(private readonly dataSource: DataSource) {}

  async revoke(jti: string, expiresAt: Date): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, $2) ON CONFLICT (jti) DO NOTHING`,
      [jti, expiresAt],
    );
    // Housekeeping: a token past its expiry is refused anyway.
    await this.dataSource.query(`DELETE FROM revoked_tokens WHERE expires_at < now()`);
  }

  async isRevoked(jti: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM revoked_tokens WHERE jti = $1`,
      [jti],
    );
    return rows.length > 0;
  }
}
