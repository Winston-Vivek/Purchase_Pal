import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { RevokedTokensService } from './revoked-tokens.service';

jest.mock('bcrypt', () => {
  const actual = jest.requireActual<typeof import('bcrypt')>('bcrypt');
  // A real compare, wrapped so the test can read which hash it was given.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  return { ...actual, compare: jest.fn(actual.compare) };
});

/**
 * F-13. A sign-in for an address with no account must cost the same as a
 * wrong password for one that has an account. Otherwise the response time
 * alone says which addresses are registered. The dummy hash used to be fixed
 * at cost 10 while real hashes used BCRYPT_ROUNDS=12: unknown addresses
 * answered about four times faster (64 ms against 254 ms in production).
 */
describe('AuthService.validate timing (F-13)', () => {
  const build = (rounds: number) => {
    const users = { findByEmail: jest.fn().mockResolvedValue(null) } as unknown as UsersService;
    const config = {
      getOrThrow: (key: string) => {
        if (key === 'BCRYPT_ROUNDS') return rounds;
        throw new Error(`unexpected ${key}`);
      },
    } as unknown as ConfigService;
    return new AuthService(users, {} as JwtService, config, {} as RevokedTokensService);
  };

  beforeEach(() => (bcrypt.compare as jest.Mock).mockClear());

  it.each([4, 12])(
    'compares an unknown address against a hash of cost %i, the configured cost',
    async (rounds) => {
      await expect(build(rounds).validate('nobody@test.dev', 'Passw0rd1')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      const hash = (bcrypt.compare as jest.Mock).mock.calls[0]?.[1] as string;
      expect(bcrypt.getRounds(hash)).toBe(rounds);
    },
  );
});
