import { applyDecorators } from '@nestjs/common';
import { IsDefined, Matches, Max, ValidateIf } from 'class-validator';

/**
 * Optional, but never null (F-11).
 *
 * `@IsOptional()` skips validation for null as well as undefined, so a PATCH
 * with `{ "productName": null }` used to pass the DTO and crash on the NOT
 * NULL column with a 500. Use this for fields the client may leave out but
 * may not clear; keep `@IsOptional()` for fields where null means "clear it".
 */
export function IsOptionalNotNull(): PropertyDecorator {
  return applyDecorators(
    ValidateIf((_object: object, value: unknown) => value !== undefined),
    IsDefined({ message: 'This field cannot be empty' }),
  );
}

/** Rejects text made only of whitespace, which `@Length(1, n)` lets through (F-18). */
export function NotBlank(): PropertyDecorator {
  return Matches(/\S/, { message: 'This field cannot be blank' });
}

/**
 * The largest amount a DECIMAL(12,2) column holds. Anything bigger used to
 * reach Postgres and come back as a 500 "numeric field overflow" (F-12).
 */
export const MAX_AMOUNT = 9_999_999_999.99;

export function MaxAmount(): PropertyDecorator {
  return Max(MAX_AMOUNT, { message: 'Must be 9,999,999,999.99 or less' });
}
