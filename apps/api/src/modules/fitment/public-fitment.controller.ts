import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  PublicFitmentQuerySchema,
  PublicVehicleFitProductsQuerySchema,
  VehicleListQuerySchema,
} from '@spareparts/contracts';

import { FitmentService } from './fitment.service';

/**
 * Public fitment reads (Domain AO).
 *
 * @remarks No authentication: reads run in the bounded public context where
 * RLS exposes edges only for published products. The evaluation semantics
 * are the contract's three states; unconfirmed absence is never evidence of
 * incompatibility. Vehicle reference definitions are shared platform data
 * readable by every actor.
 */
@Controller('catalog/fitment')
export class PublicFitmentController {
  constructor(private readonly fitmentService: FitmentService) {}

  @Get('vehicles')
  async listVehicles(@Query() query: Record<string, string>) {
    const parsed = VehicleListQuerySchema.parse(query);
    return await this.fitmentService.listVehicles(parsed);
  }

  /**
   * Tier-2 relatedness read: identities of products with a declared fit
   * for one vehicle. Buyers hydrate display truth from the authoritative
   * catalog, so this endpoint never projects pricing or imagery.
   */
  @Get('vehicles/:vehicleId/products')
  async vehicleFitProducts(
    @Param('vehicleId') vehicleId: string,
    @Query() query: Record<string, string>,
  ) {
    const parsed = PublicVehicleFitProductsQuerySchema.parse(query);
    return await this.fitmentService.listPublicFitProductsForVehicle(vehicleId, parsed);
  }

  @Get('products/:productId')
  async productFitment(
    @Param('productId') productId: string,
    @Query() query: Record<string, string>,
  ) {
    const parsed = PublicFitmentQuerySchema.parse(query);
    return await this.fitmentService.evaluatePublic(productId, parsed);
  }
}
