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
import type { ReverseAllocationRequest } from '@spareparts/contracts';

class ReverseAllocationMetadataDto {
  @ApiProperty({ description: 'User who initiated the reversal' })
  @IsString()
  @Length(1, 100)
  @Matches(/^[a-zA-Z0-9_-]+$/)
  initiatedBy!: string;

  @ApiProperty({ enum: ['cancelled', 'returned', 'correction', 'manual'] })
  @IsIn(['cancelled', 'returned', 'correction', 'manual'])
  reason!: 'cancelled' | 'returned' | 'correction' | 'manual';

  @ApiPropertyOptional({ description: 'Additional notes' })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  notes?: string;
}

/** DTO for explicit allocation reversal. */
export class ReverseAllocationDto implements ReverseAllocationRequest {
  @ApiProperty({ description: 'Tenant identifier overridden by authenticated context' })
  @IsString()
  @IsNotEmpty()
  tenantId!: string;

  @ApiProperty({ description: 'Allocation identifier' })
  @IsString()
  @Matches(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i, { message: 'Allocation ID must be a valid ULID' })
  allocationId!: string;

  @ApiProperty({ type: ReverseAllocationMetadataDto })
  @IsObject()
  @ValidateNested()
  @Type(() => ReverseAllocationMetadataDto)
  metadata!: ReverseAllocationMetadataDto;
}
