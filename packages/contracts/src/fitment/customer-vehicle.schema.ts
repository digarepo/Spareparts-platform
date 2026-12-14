import { z } from 'zod';
import { VehicleSchema } from './vehicle.schema';

/**
 * Customer vehicle selection contracts (Domain AO).
 *
 * @remarks
 * - **Authority:** mutable convenience state referencing shared definitions;
 *   never compatibility evidence and never a new vehicle type
 * - **Invariants:** guest selections are browser-bound client state and are
 *   never persisted server-side
 */

export const CustomerVehicleSchema = z.object({
  id: z.string().min(1),
  vehicleId: z.string().min(1),
  year: z.number().int().nullable(),
  label: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  vehicle: VehicleSchema,
});
export type CustomerVehicle = z.infer<typeof CustomerVehicleSchema>;

/**
 * Customer request to save a vehicle selection. The year, when present,
 * must sit inside the vehicle definition range (service-enforced).
 */
export const CustomerVehicleSaveRequestSchema = z.object({
  vehicleId: z.string().trim().min(1).max(64),
  year: z.number().int().min(1900).max(2100).optional(),
  label: z.string().trim().min(1).max(100).optional(),
});
export type CustomerVehicleSaveRequest = z.infer<typeof CustomerVehicleSaveRequestSchema>;

export const CustomerVehicleListResponseSchema = z.object({
  vehicles: z.array(CustomerVehicleSchema),
});
export type CustomerVehicleListResponse = z.infer<typeof CustomerVehicleListResponseSchema>;
