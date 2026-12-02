import { IsIn, IsString, Length } from 'class-validator';

/** Bounded tenant order transition request. */
export class TenantOrderTransitionDto {
  @IsIn(['confirmed', 'cancelled'])
  targetStatus!: 'confirmed' | 'cancelled';

  @IsString()
  @Length(10, 500)
  reason!: string;
}
