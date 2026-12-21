import { IsIn, IsString, Length } from 'class-validator';

/** Bounded tenant order transition request. */
export class TenantOrderTransitionDto {
  @IsIn(['confirmed', 'cancelled', 'in_progress', 'shipped', 'completed', 'failed'])
  targetStatus!: 'confirmed' | 'cancelled' | 'in_progress' | 'shipped' | 'completed' | 'failed';

  @IsString()
  @Length(10, 500)
  reason!: string;
}
