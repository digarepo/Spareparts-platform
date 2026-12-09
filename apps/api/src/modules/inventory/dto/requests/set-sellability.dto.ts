import {
  IsBoolean,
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
import type { SetInventorySellabilityRequest } from '@spareparts/contracts';

class SetSellabilityMetadataDto {
  @ApiProperty({ description: 'User who initiated the mutation' })
  @IsString()
  @Length(1, 100)
  @Matches(/^[a-zA-Z0-9_-]+$/)
  initiatedBy!: string;

  @ApiPropertyOptional({ description: 'Additional notes' })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  notes?: string;
}

/** DTO for explicit sellability mutations. */
export class SetSellabilityDto implements SetInventorySellabilityRequest {
  @ApiProperty({ description: 'Tenant identifier overridden by authenticated context' })
  @IsString()
  @IsNotEmpty()
  tenantId!: string;

  @ApiProperty({ description: 'Catalog variant identifier' })
  @IsString()
  @IsNotEmpty()
  catalogVariantId!: string;

  @ApiProperty({ description: 'Whether the inventory may be offered for purchase attempts' })
  @IsBoolean()
  isSellable!: boolean;

  @ApiProperty({ description: 'Governance reason' })
  @IsString()
  @Length(10, 500)
  reason!: string;

  @ApiProperty({ type: SetSellabilityMetadataDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SetSellabilityMetadataDto)
  metadata!: SetSellabilityMetadataDto;
}
