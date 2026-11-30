import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { QueryFailedError } from 'typeorm';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { SIGN_IN_FAILED } from './auth.constants';
import { RegisterDto } from './dto/register.dto';
import { RevokedTokensService } from './revoked-tokens.service';
import { sessionFingerprint } from './session-fingerprint';

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string } | undefined)?.code === '23505'
  );
}

@Injectable()
export class AuthService {
  /**
   * A real bcrypt hash of nothing useful. Compared against when no user
   * matches, so a missing address costs the same time as a wrong password —
   * otherwise the response time alone reveals which addresses have accounts.
   *
   * Made at boot with the configured cost (F-13). It used to be a literal at
   * cost 10 while real hashes used 12, so unknown addresses answered about
   * four times faster and the protection did nothing.
   */
  private readonly absentUserHash: Promise<string>;

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly revoked: RevokedTokensService,
  ) {
    this.absentUserHash = bcrypt.hash(
      'no account has this password',
      this.config.getOrThrow<number>('BCRYPT_ROUNDS'),
    );
  }

  async register(dto: RegisterDto): Promise<User> {
    const email = dto.email.toLowerCase();

    if (await this.users.findByEmail(email)) {
      throw new ConflictException('That email address is already registered');
    }

    const passwordHash = await bcrypt.hash(
      dto.password,
      this.config.getOrThrow<number>('BCRYPT_ROUNDS'),
    );

    try {
      return await this.users.create({ name: dto.name, email, passwordHash });
    } catch (error) {
      // Two registrations of one address at the same moment both pass the
      // check above; the unique index decides, and the loser gets the same
      // answer as if it had arrived second (F-12).
      if (isUniqueViolation(error)) {
        throw new ConflictException('That email address is already registered');
      }
      throw error;
    }
  }

  /** One exception, one message, whichever half of the credentials is wrong. */
  async validate(email: string, password: string): Promise<User> {
    const user = await this.users.findByEmail(email.toLowerCase());

    if (!user) {
      await bcrypt.compare(password, await this.absentUserHash);
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    if (!(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException(SIGN_IN_FAILED);
    }

    return user;
  }

  /**
   * `sub` and a password fingerprint, and nothing else: everything in here is
   * readable by the client, so it holds only what the server must check.
   *
   * BR-13: the fingerprint is what makes a password change end every session
   * issued under the old password.
   */
  /**
   * Ends one token before its expiry (F-14). A token that does not verify is
   * ignored: there is nothing to end, and logout must still succeed.
   */
  async revoke(token: string): Promise<void> {
    let claims: { jti?: string; exp?: number };
    try {
      claims = await this.jwt.verifyAsync<{ jti?: string; exp?: number }>(token);
    } catch {
      return;
    }
    if (claims.jti && claims.exp) {
      await this.revoked.revoke(claims.jti, new Date(claims.exp * 1000));
    }
  }

  signToken(user: User): string {
    return this.jwt.sign(
      {
        sub: user.id,
        pwd: sessionFingerprint(user, this.config.getOrThrow<string>('JWT_SECRET')),
      },
      // A unique id per token, so logout can revoke exactly this one (F-14).
      { jwtid: randomUUID() },
    );
  }
}
