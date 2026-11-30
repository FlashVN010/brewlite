import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { VnpayController } from './vnpay.controller';
import { VnpayService } from './vnpay.service';
import { VnpayPaymentService } from './vnpay-payment.service';

@Module({
  controllers: [VnpayController],
  providers: [
    VnpayService,
    VnpayPaymentService,
  ],
  imports: [OrdersModule],
})
export class PaymentsModule {}
