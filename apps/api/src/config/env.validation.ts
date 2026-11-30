import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidationOptions,
  registerDecorator,
  ValidateIf,
  validateSync,
} from 'class-validator';

/**
 * Environment contract for the API.
 *
 * `nestjs-best-practices` (devops-use-config-module) asks for config that fails
 * fast. The point is narrow but important: a server that boots with a missing
 * DATABASE_URL or a guessable JWT_SECRET is worse than one that refuses to
 * start, because the failure then surfaces as a security hole in production
 * instead of a crash on line one.
 *
 * Every variable here appears in `.env.example` (NFR-10).
 */

/**
 * How mail leaves the process.
 *
 * `smtp` is right locally (Mailpit) and on any host that allows outbound SMTP.
 * `brevo-api` exists because Render's free instances block ports 25, 465 and
 * 587 outright, so SMTP cannot leave the container at all.
 */
export enum MailDriver {
  Smtp = 'smtp',
  BrevoApi = 'brevo-api',
}

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

/** Accepts any zone the host's ICU database knows, e.g. `Asia/Kolkata`. */
function IsTimeZone(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isTimeZone',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || value.length === 0) return false;
          try {
            new Intl.DateTimeFormat('en-US', { timeZone: value });
            return true;
          } catch {
            return false;
          }
        },
        defaultMessage(): string {
          return '$property must be a valid IANA time zone, for example Asia/Kolkata';
        },
      },
    });
  };
}

export class EnvironmentVariables {
  @IsEnum(NodeEnv, { message: 'NODE_ENV must be development, test or production' })
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsString()
  @IsNotEmpty()
  @Matches(/^postgres(ql)?:\/\//, {
    message: 'DATABASE_URL must be a postgresql:// connection string',
  })
  DATABASE_URL!: string;

  /**
   * 32 characters is the floor, not a suggestion. A short secret makes the
   * session cookie forgeable, which would defeat every ownership check in the
   * app (BR-09). Generate one with `openssl rand -base64 48`.
   */
  @IsString()
  @MinLength(32, {
    message:
      'JWT_SECRET must be at least 32 characters. Generate one with: openssl rand -base64 48',
  })
  JWT_SECRET!: string;

  @IsString()
  @Matches(/^\d+[smhdw]$/, {
    message: 'JWT_EXPIRES_IN must look like 15m, 12h, 7d or 2w',
  })
  JWT_EXPIRES_IN: string = '7d';

  /** requirements §11: bcrypt cost >= 10. The minimum is enforced, not assumed. */
  @Type(() => Number)
  @IsInt()
  @Min(10, { message: 'BCRYPT_ROUNDS must be at least 10 (requirements §11)' })
  @Max(15, { message: 'BCRYPT_ROUNDS above 15 makes every login painfully slow' })
  BCRYPT_ROUNDS: number = 12;

  /**
   * The one browser origin allowed to send credentialed requests. Credentialed
   * CORS cannot use `*`, so this must be an exact origin.
   */
  @IsString()
  @Matches(/^https?:\/\/[^/]+$/, {
    message: 'WEB_ORIGIN must be a bare origin such as http://localhost:5173 (no trailing path)',
  })
  WEB_ORIGIN: string = 'http://localhost:5173';

  /** BR-05 / D-10: the zone "today" is resolved in for every deadline. */
  @IsTimeZone()
  APP_TIMEZONE: string = 'Asia/Kolkata';

  /** BR-10 / NFR-11: receipt storage, which must stay outside any static route. */
  @IsString()
  @IsNotEmpty()
  UPLOAD_DIR: string = './var/uploads';

  /**
   * On for a managed Postgres, off for the one in docker-compose. Declared so
   * a missing value is a documented default rather than a surprise at boot.
   *
   * Explicitly `=== 'true'` and NOT `@Type(() => Boolean)`: everything in
   * `process.env` is a string, and `Boolean('false')` is `true`, so the
   * declarative version turns `DATABASE_SSL=false` — the line `.env.example`
   * ships — into SSL being *on*, against a local Postgres that has no
   * certificate to offer. Nothing then connects.
   */
  @Transform(({ value }) => value === true || value === 'true', { toClassOnly: true })
  @IsBoolean()
  DATABASE_SSL: boolean = false;

  /**
   * How many attempts an address gets at the authentication endpoints before
   * they are refused, and over how many seconds.
   *
   * Five a minute is generous for a person and useless for a script. It
   * matters most for /auth/forgot-password, which sends mail to an address an
   * anonymous caller picks — unthrottled, that is an email-bombing tool.
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_AUTH_LIMIT: number = 5;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_AUTH_TTL: number = 60;

  /**
   * Per-account ceiling on login, register and forgot-password, keyed by the
   * email in the body (F-01). The per-address limit alone lets a botnet guess
   * one account's password from many addresses, and behind a proxy it was
   * the only thing counted at all.
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_ACCOUNT_LIMIT: number = 10;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_ACCOUNT_TTL: number = 900;

  /**
   * Per-user ceiling on the signed-in routes that check the current password:
   * change-password and change-email (F-10). Without it, anyone holding a
   * session could guess the password without limit and take the account over.
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_USER_LIMIT: number = 5;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_USER_TTL: number = 900;

  /**
   * How many reverse proxies sit in front of the API, so Express can find the
   * real client address in X-Forwarded-For (F-01). 0 means none: req.ip is
   * the connecting socket. Never "true": that trusts the left-most entry,
   * which the caller writes. Behind Vercel's rewrite to Render this is 2
   * (Vercel, then Render's load balancer); measure it once if the hosting
   * changes.
   */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5)
  TRUST_PROXY_HOPS: number = 0;

  /**
   * Shared with whatever calls the reminder endpoint. Empty means the
   * endpoint refuses everyone, which is the right default: a missing secret
   * must not become an open door.
   */
  @IsString()
  CRON_SECRET: string = '';

  /**
   * Total receipt storage per user, in MB (F-15). Without it one account
   * could fill the API host's disk: purchases are unlimited, and each holds
   * five 5 MB receipts.
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  RECEIPT_QUOTA_MB: number = 100;

  // ------------------------------------------------------------------ mail --
  // Defaults point at the Mailpit container in docker-compose, which catches
  // everything locally. Any SMTP provider works by changing these four.

  @IsEnum(MailDriver, { message: "MAIL_DRIVER must be 'smtp' or 'brevo-api'" })
  MAIL_DRIVER: MailDriver = MailDriver.Smtp;

  /** Required only when MAIL_DRIVER is brevo-api. Brevo's REST key, which is
   *  the `xkeysib-` one — not the SMTP key. Checked at boot (F-03): without
   *  it the app used to start normally and then drop every email. */
  @IsString()
  @ValidateIf((env: EnvironmentVariables) => env.MAIL_DRIVER === MailDriver.BrevoApi)
  @IsNotEmpty({ message: 'BREVO_API_KEY is required when MAIL_DRIVER is brevo-api' })
  BREVO_API_KEY: string = '';

  @IsString()
  @IsNotEmpty()
  SMTP_HOST: string = 'localhost';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT: number = 1025;

  /** Empty for Mailpit, which accepts anything. A real provider needs both. */
  @IsString()
  SMTP_USER: string = '';

  @IsString()
  SMTP_PASS: string = '';

  @IsString()
  @IsNotEmpty()
  MAIL_FROM: string = 'Purchase Tracker <no-reply@purchasetracker.local>';

  /**
   * The base for links in emails.
   *
   * Deliberately from config and never from a request header: a reset link
   * built from the Host header can be rewritten by whoever sends the request,
   * which turns "reset your password" into a credential harvester.
   */
  @IsString()
  @Matches(/^https?:\/\/[^/]+$/, {
    message: 'APP_URL must be a bare origin such as http://localhost:5173',
  })
  APP_URL: string = 'http://localhost:5173';
}

/**
 * Passed to `ConfigModule.forRoot({ validate })`. Nest uses the returned
 * instance as the config source, so `ConfigService.get('PORT')` hands back a
 * real number rather than the string Node put in `process.env`.
 */
export function validateEnv(raw: Record<string, unknown>): EnvironmentVariables {
  const config = plainToInstance(EnvironmentVariables, raw, {
    // process.env holds hundreds of unrelated keys; take only what we declared.
    excludeExtraneousValues: false,
  });

  const errors = validateSync(config, {
    skipMissingProperties: false,
    forbidUnknownValues: false,
  });

  if (errors.length > 0) {
    const details = errors
      .map((error) => {
        const messages = Object.values(error.constraints ?? {}).join('; ');
        return `  - ${error.property}: ${messages}`;
      })
      .join('\n');

    throw new Error(
      `Invalid environment.\n\n${details}\n\n` +
        `Fix your .env (copy .env.example if you have not yet) and start again.\n`,
    );
  }

  return config;
}
