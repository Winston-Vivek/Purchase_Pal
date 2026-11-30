import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F-14: tokens revoked by logout.
 *
 * A JWT cannot be un-issued, so logout records the token's id (`jti`) here
 * until the moment it would have expired anyway. Rows past `expires_at` are
 * useless and are purged on the next logout.
 */
export class RevokedTokens1794000000000 implements MigrationInterface {
  name = 'RevokedTokens1794000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "revoked_tokens" (
        "jti" uuid NOT NULL,
        "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_revoked_tokens" PRIMARY KEY ("jti")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_revoked_tokens_expires_at" ON "revoked_tokens" ("expires_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "revoked_tokens"`);
  }
}
