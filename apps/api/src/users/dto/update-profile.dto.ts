import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { IsOptionalNotNull, NotBlank } from '../../common/validation/validators';

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Ada Lovelace', maxLength: 80 })
  @IsOptionalNotNull()
  @IsString()
  @Length(1, 80)
  @NotBlank()
  name?: string;
}
