import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { validationExceptionFactory } from './common/errors/validation-exception.factory';

/**
 * Tells Express how many proxies to trust when reading X-Forwarded-For.
 *
 * A hop count, never `true`: `true` trusts the left-most entry, which any
 * caller can write, so a fresh fake address per request would get a fresh
 * rate-limit bucket. With a count, only entries added by our own proxies are
 * believed.
 */
export function applyTrustProxy(app: INestApplication, hops: number): void {
  const express = app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void };
  express.set('trust proxy', hops > 0 ? hops : false);
}

/**
 * The browser-safety headers helmet would set, written out because there are
 * only a handful and each one is worth being able to read.
 *
 * - nosniff: a receipt is served as its declared type, never re-guessed. A
 *   PNG/HTML polyglot passes the magic-byte check by design.
 * - DENY / frame-ancestors: nothing here is meant to be framed.
 * - no-store: every API answer is private to one signed-in user. Without it
 *   Vercel's rewrite marked them `Cache-Control: public`.
 * - CSP `default-src 'none'`: the API serves JSON and files, never a page
 *   (the Swagger UI at /api/docs is outside /api/v1 and keeps working).
 */
export function applySecurityHeaders(app: INestApplication): void {
  const express = app.getHttpAdapter().getInstance() as {
    disable(setting: string): void;
    use(handler: (req: Request, res: Response, next: NextFunction) => void): void;
  };
  express.disable('x-powered-by');

  express.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api/v1')) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    }
    next();
  });
}

/**
 * Every piece of global wiring the app needs, in one function.
 *
 * `main.ts` and the e2e tests both call this, and that is the whole point
 * (test-e2e-supertest). If the test app were assembled separately it would
 * drift from the real one, and the suite would start proving things about an
 * application that nobody ships — the prefix, the validation rules or the
 * cookie parsing could all differ without a single test turning red.
 */
export function setupApp(app: INestApplication): INestApplication {
  const config = app.get(ConfigService);

  // F-01: behind a proxy, req.ip is the proxy unless Express is told how many
  // hops to skip. Without this every user shared one rate-limit bucket.
  applyTrustProxy(app, config.get<number>('TRUST_PROXY_HOPS') ?? 0);
  // F-16 / F-06: security headers on every response, from the API itself.
  // It is reachable directly at *.onrender.com, so it cannot rely on the
  // headers Vercel adds to the web app.
  applySecurityHeaders(app);

  // requirements §9: every route lives under /api/v1.
  app.setGlobalPrefix('api/v1');

  // The JWT arrives as an httpOnly cookie (D-04), so it has to be parsed
  // before any guard can read it.
  app.use(cookieParser());

  // Credentialed CORS cannot use a wildcard origin, so this is one exact
  // origin from config (requirements §11).
  app.enableCors({
    origin: config.getOrThrow<string>('WEB_ORIGIN'),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      // Strip anything not declared on the DTO...
      whitelist: true,
      // ...and reject it outright, so `{ isAdmin: true }` is a 400 rather than
      // a silently ignored field (API-ERR-04, security-validate-all-input).
      forbidNonWhitelisted: true,
      // Turn plain JSON into DTO instances so @Type() conversions apply.
      transform: true,
      // Reshapes class-validator output into { code, message, fields }.
      exceptionFactory: validationExceptionFactory,
    }),
  );

  // Registered after the pipe so it also catches what the pipe throws.
  app.useGlobalFilters(new AllExceptionsFilter());

  // Lets Nest run onModuleDestroy (closing the TypeORM pool) on SIGTERM
  // (devops-graceful-shutdown).
  app.enableShutdownHooks();

  return app;
}
