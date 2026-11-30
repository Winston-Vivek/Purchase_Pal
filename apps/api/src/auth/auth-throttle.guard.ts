import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { ThrottlerRequest } from '@nestjs/throttler';

/** Per client address. */
export const AUTH_THROTTLER = 'auth';
/** Per account, keyed by the email in the request body. */
export const ACCOUNT_THROTTLER = 'account';
/** Per signed-in user. */
export const USER_THROTTLER = 'user';

type Req = { body?: unknown; user?: { id?: string } };

/** The email a request is about, normalised so `ADA@x` and `ada@x` share a count. */
function emailOf(req: Req): string | null {
  const body = req.body as { email?: unknown } | undefined;
  return typeof body?.email === 'string' ? body.email.trim().toLowerCase() : null;
}

/**
 * The ceiling on the anonymous authentication endpoints.
 *
 * Applied to those routes only, rather than globally: an ordinary session
 * reading its own purchases must not be refused because someone else on the
 * same network is guessing passwords. The endpoints that need it are the ones
 * an anonymous caller can reach and make the server do work — login, register,
 * reset-password, and above all forgot-password, which sends mail to an
 * address the caller picks.
 *
 * Two counts apply (F-01): one per client address, and one per account, so a
 * botnet cannot guess one account's password from many addresses.
 */
@Injectable()
export class AuthThrottleGuard extends ThrottlerGuard {
  protected override async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const { name } = props.throttler;

    if (name === USER_THROTTLER) return true;

    if (name === ACCOUNT_THROTTLER) {
      const { req } = this.getRequestResponse(props.context) as { req: Req };
      const email = emailOf(req);
      // reset-password carries a token, not an email: only the per-address count applies.
      if (email === null) return true;
      return super.handleRequest({ ...props, getTracker: () => Promise.resolve(email) });
    }

    return super.handleRequest(props);
  }
}

/**
 * The ceiling on signed-in routes that verify the current password:
 * change-password and change-email (F-10).
 *
 * Keyed by user id, not address: the threat is someone who already holds a
 * session (a stolen cookie, an unlocked shared computer) guessing the
 * password to make that access permanent. Must run after JwtAuthGuard, which
 * it does, because that guard is global and route guards run after it.
 */
@Injectable()
export class UserThrottleGuard extends ThrottlerGuard {
  protected override async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    if (props.throttler.name !== USER_THROTTLER) return true;

    const { req } = this.getRequestResponse(props.context) as { req: Req };
    const id = req.user?.id;
    if (!id) return true;
    return super.handleRequest({ ...props, getTracker: () => Promise.resolve(id) });
  }
}
