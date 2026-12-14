import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { CustomerController } from './customer.controller';
import { CustomerService } from './customer.service';
import { GuestConversionService } from './guest-conversion.service';

/** Customer self-service profile and saved-address authority module. */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [CustomerController],
  providers: [CustomerService, GuestConversionService],
  exports: [CustomerService, GuestConversionService],
})
export class CustomerModule {}
