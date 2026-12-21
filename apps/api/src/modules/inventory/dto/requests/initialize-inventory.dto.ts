import {
  IsBoolean,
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
import type { InventoryInitializationRequest } from '@spareparts/contracts';

class InitializeInventoryMetadataDto {
  @ApiProperty({ description: 'User who initialized inventory' })
  @IsString()
  @Length(1, 100)
  @Matches(/^[a-zA-Z0-9_-]+$/)
  initiatedBy!: string;

  @ApiPropertyOptional({ description: 'Additional notes' })
  @IsOptional()
  @IsString()
  @Length(1, 1000)
  notes?: string;

  @ApiProperty({ enum: ['opening', 'restock', 'correction', 'damage', 'shrinkage', 'return'] })
  @IsIn(['opening', 'restock', 'correction', 'damage', 'shrinkage', 'return'])
  reasonCode!: 'opening' | 'restock' | 'correction' | 'damage' | 'shrinkage' | 'return';
}

/** DTO for explicit inventory initialization. */
export class InitializeInventoryDto implements InventoryInitializationRequest {
  @ApiPropertyOptional({ description: 'Tenant identifier overridden by authenticated context' })
  @IsOptional()
  @IsString()
  tenantId?: string;

  @ApiProperty({ description: 'Catalog variant identifier' })
  @IsString()
  @IsNotEmpty()
  catalogVariantId!: string;

  @ApiProperty({ description: 'Opening on-hand quantity', minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(1000000)
  openingQuantity!: number;

  @ApiProperty({ description: 'Initial sellability decision' })
  @IsBoolean()
  isSellable!: boolean;

  @ApiPropertyOptional({ description: 'Low stock threshold' })
  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;

  @ApiProperty({ description: 'Governance reason' })
  @IsString()
  @Length(10, 500)
  reason!: string;

  @ApiPropertyOptional({ description: 'External reference ULID' })
  @IsOptional()
  @IsString()
  @Matches(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i, { message: 'Reference ID must be a valid ULID' })
  referenceId?: string;

  @ApiProperty({ type: InitializeInventoryMetadataDto })
  @IsObject()
  @ValidateNested()
  @Type(() => InitializeInventoryMetadataDto)
  metadata!: InitializeInventoryMetadataDto;
}
