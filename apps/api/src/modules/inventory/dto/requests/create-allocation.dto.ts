import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CreateAllocationRequest } from '@spareparts/contracts';

class CreateAllocationMetadataDto {
  @ApiProperty({ description: 'User who initiated the allocation' })
  @IsString({ message: 'Initiated by must be a string' })
  @Length(1, 100, { message: 'Initiated by must be between 1 and 100 characters' })
  @Matches(/^[a-zA-Z0-9_-]+$/, { message: 'Initiated by contains invalid characters' })
  initiatedBy!: string;

  @ApiPropertyOptional({ description: 'Additional notes', maxLength: 500 })
  @IsOptional()
  @IsString({ message: 'Notes must be a string' })
  @Length(1, 500, { message: 'Notes must be between 1 and 500 characters' })
  notes?: string;
}

/**
 * DTO for allocation creation requests.
 *
 * @remarks
 * - Validates incoming allocation data
 * - Enforces business rules for durable commitments
 * - Supports OpenAPI documentation generation
 */
export class CreateAllocationDto implements CreateAllocationRequest {
  @ApiProperty({ description: 'Tenant identifier overridden by authenticated context' })
  @IsString({ message: 'Tenant ID must be a string' })
  @IsNotEmpty({ message: 'Tenant ID is required' })
  tenantId!: string;

  @ApiProperty({ description: 'Catalog variant identifier' })
  @IsString({ message: 'Catalog variant ID must be a string' })
  @IsNotEmpty({ message: 'Catalog variant ID is required' })
  catalogVariantId!: string;

  @ApiProperty({ description: 'Quantity to allocate', minimum: 1, maximum: 2147483647 })
  @IsInt({ message: 'Quantity must be a whole number' })
  @Min(1, { message: 'Quantity must be at least 1' })
  @Max(2147483647, { message: 'Quantity is too large' })
  quantity!: number;

  @ApiProperty({ description: 'Purpose of allocation', enum: ['order', 'fulfillment'] })
  @IsIn(['order', 'fulfillment'], { message: 'Invalid allocation purpose' })
  purpose!: 'order' | 'fulfillment';

  @ApiProperty({ description: 'Reference identifier ULID' })
  @IsString({ message: 'Reference ID must be a string' })
  @Matches(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i, { message: 'Reference ID must be a valid ULID' })
  referenceId!: string;

  @ApiProperty({ description: 'Metadata for the allocation', type: CreateAllocationMetadataDto })
  @IsObject({ message: 'Metadata must be an object' })
  @ValidateNested({ message: 'Metadata validation failed' })
  @Type(() => CreateAllocationMetadataDto)
  metadata!: CreateAllocationMetadataDto;
}
