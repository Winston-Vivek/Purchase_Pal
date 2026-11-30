import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, Max, Min } from 'class-validator';
import { IsOptionalNotNull } from '../../common/validation/validators';

/**
 * Ranges from requirements §7. Both optional, so a client can change one
 * window without resending the other.
 */
export class UpdateSettingsDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 365, default: 30 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(365)
  warrantyAlertDays?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 60, default: 7 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(60)
  returnAlertDays?: number;

  /** BR-12. Wider range than a return, because a service can be a year out. */
  @ApiPropertyOptional({ minimum: 1, maximum: 365, default: 14 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(365)
  serviceAlertDays?: number;

  /** BR-16. */
  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  emailReminders?: boolean;
}
