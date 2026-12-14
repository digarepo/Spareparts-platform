import {
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ReleaseReservationRequest } from '@spareparts/contracts';

class ReleaseReservationMetadataDto {
  @ApiProperty({
    description: 'User who initiated the release',
    example: 'user_123',
  })
  @IsString({ message: 'Initiated by must be a string' })
  @Length(1, 100, { message: 'Initiated by must be between 1 and 100 characters' })
  @Matches(/^[a-zA-Z0-9_-]+$/, { message: 'Initiated by contains invalid characters' })
  initiatedBy!: string;

  @ApiProperty({
    description: 'Reason classification for the release',
    enum: ['expired', 'cancelled', 'converted', 'manual'],
    example: 'manual',
  })
  @IsIn(['expired', 'cancelled', 'converted', 'manual'], {
    message: 'Release reason must be a supported classification',
  })
  reason!: 'expired' | 'cancelled' | 'converted' | 'manual';

  @ApiPropertyOptional({
    description: 'Additional notes',
    example: 'Customer cancelled the hold',
    maxLength: 500,
  })
  @IsOptional()
  @IsString({ message: 'Notes must be a string' })
  @Length(1, 500, { message: 'Notes must be between 1 and 500 characters' })
  notes?: string;
}

/** DTO for durable reservation release requests. */
export class ReleaseReservationDto implements ReleaseReservationRequest {
  @ApiProperty({
    description: 'Tenant identifier (overridden by authenticated context)',
    example: 'tenant_123456789',
  })
  @IsString({ message: 'Tenant ID must be a string' })
  @IsNotEmpty({ message: 'Tenant ID is required' })
  tenantId!: string;

  @ApiProperty({
    description: 'Reservation identifier',
    example: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
  })
  @IsString({ message: 'Reservation ID must be a string' })
  @Matches(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i, { message: 'Reservation ID must be a valid ULID' })
  reservationId!: string;

  @ApiProperty({
    description: 'Release metadata',
    type: ReleaseReservationMetadataDto,
  })
  @IsObject({ message: 'Metadata must be an object' })
  @ValidateNested({ message: 'Metadata validation failed' })
  @Type(() => ReleaseReservationMetadataDto)
  metadata!: ReleaseReservationMetadataDto;
}
