import { ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { PaymentsModule } from '../src/payments/payments.module';
import { VnpayPaymentService } from '../src/payments/vnpay-payment.service';

// These route tests replace authentication without loading Passport's ESM implementation.
jest.mock('../src/auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {},
}));

describe('VNPAY-only payment routes', () => {
  let app: INestApplication;
  const paymentUrl = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_TxnRef=test';
  const vnpay = { createPaymentUrl: jest.fn(), reconcilePayment: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        PaymentsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(VnpayPaymentService)
      .useValue(vnpay)
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<{ user: { sub: number; email: string } }>();
          req.user = { sub: 7, email: 'routes@example.invalid' };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  beforeEach(() => {
    vnpay.createPaymentUrl.mockReset().mockResolvedValue({ paymentUrl });
    vnpay.reconcilePayment.mockReset().mockResolvedValue({
      orderCode: 'ORD-20261130-0012', status: 'PAYMENT_FAILED', pending: false, message: 'Failed',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['CARD', 'WALLET'])('does not expose simulated %s payments', async (method) => {
    await request(app.getHttpServer())
      .post('/payments')
      .set('Idempotency-Key', 'removed-mock-route')
      .set('x-mock-result', 'success')
      .send({ orderId: 'ORD-20261130-0012', method })
      .expect(404);
    expect(vnpay.createPaymentUrl).not.toHaveBeenCalled();
  });

  it('still creates a VNPAY redirect for the existing order', async () => {
    const response = await request(app.getHttpServer())
      .post('/payments/vnpay/create')
      .send({ orderId: 'ORD-20261130-0012' })
      .expect(201);
    expect(response.body).toEqual({ paymentUrl });
    expect(vnpay.createPaymentUrl).toHaveBeenCalledWith(
      7, 'ORD-20261130-0012', expect.any(String), undefined,
    );
  });

  it('routes reconciliation with the authenticated owner and rejects an empty order code', async () => {
    await request(app.getHttpServer()).post('/payments/vnpay/reconcile')
      .send({ orderId: 'ORD-20261130-0012' }).expect(201);
    expect(vnpay.reconcilePayment).toHaveBeenCalledWith(7, 'ORD-20261130-0012', expect.any(String));
    await request(app.getHttpServer()).post('/payments/vnpay/reconcile').send({ orderId: '' }).expect(400);
    expect(vnpay.reconcilePayment).toHaveBeenCalledTimes(1);
  });
});
