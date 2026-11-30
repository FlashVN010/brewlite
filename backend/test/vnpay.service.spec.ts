import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHmac } from 'crypto';
import { VnpayService } from '../src/payments/vnpay.service';
import { VnpayPaymentService } from '../src/payments/vnpay-payment.service';
import { PrismaService } from '../prisma/prisma.service';

const SECRET = 'TESTSECRETTESTSECRETTESTSECRET12';

function makeService() {
  const config = new ConfigService({
    VNPAY_TMN_CODE: 'TESTCODE',
    VNPAY_HASH_SECRET: SECRET,
    VNPAY_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    VNPAY_RETURN_URL: 'http://localhost:3000/checkout/vnpay-return',
  });
  return new VnpayService(config);
}

describe('VnpayPaymentService persistence', () => {
    let service: VnpayPaymentService;
    const order = { id: 12, userId: 1, total: 75000, status: 'PENDING', createdAt: new Date(2026, 9, 27) };
    const tx = {
      payment: {
        findMany: jest.fn<(...args: unknown[]) => Promise<unknown[]>>(),
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        updateMany: jest.fn<(...args: unknown[]) => Promise<{ count: number }>>(),
      },
      order: { updateMany: jest.fn<(...args: unknown[]) => Promise<{ count: number }>>() },
      user: { update: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
    };
    const prisma = {
      order: {
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findUniqueOrThrow: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      payment: {
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findMany: jest.fn<(...args: unknown[]) => Promise<unknown[]>>(),
        count: jest.fn<(...args: unknown[]) => Promise<number>>(),
      },
      $transaction: jest.fn<(callback: (client: typeof tx) => Promise<unknown>) => Promise<unknown>>(),
    };
    const vnpay = {
      verify: jest.fn<(...args: unknown[]) => unknown>(),
      buildPaymentUrl: jest.fn<(...args: unknown[]) => string>(),
      queryTransaction: jest.fn<(...args: unknown[]) => Promise<Record<string, string>>>(),
    };
    const params = {
      vnp_TxnRef: '12T1700000000000', vnp_Amount: '7500000',
      vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: 'TXN-12',
    };

    beforeEach(async () => {
      jest.resetAllMocks();
      prisma.order.findUnique.mockResolvedValue(order);
      prisma.payment.findUnique.mockResolvedValue(null);
      prisma.payment.findMany.mockResolvedValue([]);
      prisma.payment.count.mockResolvedValue(0);
      prisma.order.findUniqueOrThrow.mockResolvedValue(order);
      tx.payment.findMany.mockResolvedValue([]);
      prisma.$transaction.mockImplementation((callback) => callback(tx));
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.payment.updateMany.mockResolvedValue({ count: 1 });
      vnpay.buildPaymentUrl.mockReturnValue('https://example.invalid/payment');
      vnpay.verify.mockReturnValue({ valid: true, params });
      const module = await Test.createTestingModule({
        providers: [
          VnpayPaymentService,
          { provide: PrismaService, useValue: prisma },
          { provide: VnpayService, useValue: vnpay },
        ],
      }).compile();
      service = module.get(VnpayPaymentService);
    });

    it('stores successful transaction metadata and loyalty application', async () => {
      await expect(service.handleIpn({})).resolves.toEqual({ RspCode: '00', Message: 'Confirm Success' });
      expect(tx.payment.create).toHaveBeenCalledWith({
        data: {
          orderId: 12, idempotencyKey: 'vnpay:12T1700000000000', amount: 75000,
          method: 'VNPAY', status: 'PAID', transactionId: 'TXN-12', reason: null,
          loyaltyApplied: true,
        },
      });
      expect(tx.user.update).toHaveBeenCalledWith({
        where: { id: 1 }, data: { loyaltyPoints: { increment: 7 } },
      });
    });

    it('records failed attempts without awarding points and treats retries as duplicates', async () => {
      vnpay.verify.mockReturnValue({
        valid: true, params: { ...params, vnp_ResponseCode: '24', vnp_TransactionStatus: '02' },
      });
      await service.handleIpn({});
      expect(tx.payment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          status: 'PAYMENT_FAILED', transactionId: null, reason: 'Bạn đã hủy giao dịch',
          loyaltyApplied: false,
        }),
      });
      expect(tx.user.update).not.toHaveBeenCalled();
      prisma.payment.findUnique.mockResolvedValue({ id: 1 });
      await expect(service.handleIpn({})).resolves.toMatchObject({ RspCode: '02' });
      expect(tx.payment.create).toHaveBeenCalledTimes(1);
    });

    it('records pending payment before returning a VNPAY URL', async () => {
      await expect(service.createPaymentUrl(1, 'ORD-20261027-0012', '127.0.0.1'))
        .resolves.toEqual({ paymentUrl: 'https://example.invalid/payment' });
      expect(tx.payment.create).toHaveBeenCalledWith({
        data: {
          orderId: 12, idempotencyKey: expect.stringMatching(/^vnpay:12T\d+$/),
          amount: 75000, method: 'VNPAY', status: 'PENDING',
          gatewayUrl: 'https://example.invalid/payment', createdAt: expect.any(Date),
        },
      });
    });

    it('returns the saved pending URL without creating another payment', async () => {
      const now = new Date();
      const gatewayUrl = makeService().buildPaymentUrl({
        txnRef: `12T${now.getTime()}`, amount: 75000, orderInfo: 'same attempt',
        ipAddr: '127.0.0.1', now,
      });
      tx.payment.findMany.mockResolvedValue([{
        id: 3, method: 'VNPAY', amount: 75000, status: 'PENDING',
        idempotencyKey: `vnpay:12T${now.getTime()}`, gatewayUrl,
      }]);
      await expect(service.createPaymentUrl(1, 'ORD-20261027-0012', '127.0.0.1'))
        .resolves.toEqual({ paymentUrl: gatewayUrl });
      expect(tx.payment.create).not.toHaveBeenCalled();
      expect(vnpay.buildPaymentUrl).not.toHaveBeenCalled();
    });

    it('does not replace or extend an expired pending attempt', async () => {
      const now = new Date(Date.now() - 20 * 60000);
      const gatewayUrl = makeService().buildPaymentUrl({
        txnRef: `12T${now.getTime()}`, amount: 75000, orderInfo: 'expired',
        ipAddr: '127.0.0.1', now,
      });
      tx.payment.findMany.mockResolvedValue([{
        id: 3, method: 'VNPAY', amount: 75000, status: 'PENDING',
        idempotencyKey: `vnpay:12T${now.getTime()}`, gatewayUrl,
      }]);
      await expect(service.createPaymentUrl(1, 'ORD-20261027-0012', '127.0.0.1'))
        .rejects.toThrow('hết hạn');
      expect(tx.payment.create).not.toHaveBeenCalled();
      expect(tx.payment.updateMany).not.toHaveBeenCalled();
    });

    it.each(['PAID', 'PREPARING', 'CANCELLED'])('does not resume a %s order', async (status) => {
      prisma.order.findUnique.mockResolvedValue({ ...order, status });
      await expect(service.createPaymentUrl(1, 'ORD-20261027-0012', '127.0.0.1'))
        .rejects.toThrow('không thể thanh toán');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('reconstructs a legacy pending URL without a new reference or expiry window', async () => {
      const now = new Date();
      const idempotencyKey = `vnpay:12T${now.getTime()}`;
      tx.payment.findMany.mockResolvedValue([{
        id: 3, method: 'VNPAY', amount: 75000, status: 'PENDING', idempotencyKey, gatewayUrl: null,
      }]);
      vnpay.buildPaymentUrl.mockReturnValue(makeService().buildPaymentUrl({
        txnRef: `12T${now.getTime()}`, amount: 75000, orderInfo: 'legacy', ipAddr: '127.0.0.1', now,
      }));
      await service.createPaymentUrl(1, 'ORD-20261027-0012', '127.0.0.1');
      expect(vnpay.buildPaymentUrl).toHaveBeenCalledWith(expect.objectContaining({
        txnRef: `12T${now.getTime()}`, now,
      }));
      expect(tx.payment.create).not.toHaveBeenCalled();
    });

    it.each(['00', '02', '01', '07'])('reconciles gateway status %s without confusing query success with payment success', async (status) => {
      prisma.payment.findMany.mockResolvedValue([{
        id: 3, idempotencyKey: 'vnpay:12T1700000000000', gatewayUrl: null,
      }]);
      prisma.payment.findUnique.mockResolvedValue({ id: 3, status: 'PENDING' });
      vnpay.queryTransaction.mockResolvedValue({ ...params, vnp_TransactionStatus: status });
      await service.reconcilePayment(1, 'ORD-20261027-0012', '127.0.0.1');
      expect(vnpay.queryTransaction).toHaveBeenCalledWith(
        '12T1700000000000', VnpayService.formatDate(new Date(1700000000000)), '127.0.0.1',
      );
      if (status === '00' || status === '02') {
        expect(tx.payment.updateMany).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ status: status === '00' ? 'PAID' : 'PAYMENT_FAILED' }),
        }));
      } else {
        expect(prisma.$transaction).not.toHaveBeenCalled();
      }
      expect(tx.user.update).toHaveBeenCalledTimes(status === '00' ? 1 : 0);
    });

    it('leaves the payment untouched when reconciliation fails', async () => {
      prisma.payment.findMany.mockResolvedValue([{
        id: 3, idempotencyKey: 'vnpay:12T1700000000000', gatewayUrl: null,
      }]);
      vnpay.queryTransaction.mockRejectedValue(new Error('Gateway unavailable'));
      await expect(service.reconcilePayment(1, 'ORD-20261027-0012', '127.0.0.1'))
        .rejects.toThrow('Gateway unavailable');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('blocks reconciliation and resumption for another customer', async () => {
      await expect(service.reconcilePayment(2, 'ORD-20261027-0012', '127.0.0.1'))
        .rejects.toThrow('không có quyền');
      await expect(service.createPaymentUrl(2, 'ORD-20261027-0012', '127.0.0.1'))
        .rejects.toThrow('không có quyền');
      expect(vnpay.queryTransaction).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not confirm a reconciliation with the wrong amount', async () => {
      prisma.payment.findMany.mockResolvedValue([{
        id: 3, idempotencyKey: 'vnpay:12T1700000000000', gatewayUrl: null,
      }]);
      vnpay.queryTransaction.mockResolvedValue({ ...params, vnp_Amount: '100' });
      await expect(service.reconcilePayment(1, 'ORD-20261027-0012', '127.0.0.1'))
        .rejects.toThrow('không khớp');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not turn a suspicious callback into a failed, cancellable order', async () => {
      vnpay.verify.mockReturnValue({
        valid: true, params: { ...params, vnp_ResponseCode: '07', vnp_TransactionStatus: '07' },
      });
      await expect(service.handleIpn({})).resolves.toMatchObject({ RspCode: '99' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('updates the pending payment from callback rather than inserting a duplicate', async () => {
      prisma.payment.findUnique.mockResolvedValue({ id: 3, status: 'PENDING' });
      await expect(service.handleIpn({})).resolves.toMatchObject({ RspCode: '00' });
      expect(tx.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 3, status: 'PENDING' },
        data: expect.objectContaining({ status: 'PAID', transactionId: 'TXN-12' }),
      });
      expect(tx.payment.create).not.toHaveBeenCalled();
      expect(tx.user.update).toHaveBeenCalledTimes(1);
    });
});

describe('VnpayService QueryDr', () => {
  const responseFields = [
    'vnp_ResponseId', 'vnp_Command', 'vnp_ResponseCode', 'vnp_Message',
    'vnp_TmnCode', 'vnp_TxnRef', 'vnp_Amount', 'vnp_BankCode', 'vnp_PayDate',
    'vnp_TransactionNo', 'vnp_TransactionType', 'vnp_TransactionStatus',
    'vnp_OrderInfo', 'vnp_PromotionCode', 'vnp_PromotionAmount',
  ];
  function signedResponse(overrides: Record<string, string> = {}) {
    const result: Record<string, string> = {
      vnp_ResponseId: 'response1', vnp_Command: 'querydr', vnp_ResponseCode: '00',
      vnp_Message: 'Success', vnp_TmnCode: 'TESTCODE', vnp_TxnRef: '12T1700000000000',
      vnp_Amount: '7500000', vnp_BankCode: 'NCB', vnp_PayDate: '20261130130000',
      vnp_TransactionNo: '123456', vnp_TransactionType: '01', vnp_TransactionStatus: '00',
      vnp_OrderInfo: 'Payment', ...overrides,
    };
    result.vnp_SecureHash = createHmac('sha512', SECRET)
      .update(responseFields.map((key) => result[key] ?? '').join('|')).digest('hex');
    return result;
  }
  afterEach(() => { jest.restoreAllMocks(); });

  it('signs the pipe-delimited request and validates the signed gateway response', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(signedResponse())));
    await expect(makeService().queryTransaction('12T1700000000000', '20231115061320', '127.0.0.1'))
      .resolves.toMatchObject({ vnp_TransactionStatus: '00' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://sandbox.vnpayment.vn/merchant_webapi/api/transaction');
    const sent = JSON.parse(String(options?.body)) as Record<string, string>;
    const data = [
      sent.vnp_RequestId, '2.1.0', 'querydr', 'TESTCODE', '12T1700000000000',
      '20231115061320', sent.vnp_CreateDate, '127.0.0.1', sent.vnp_OrderInfo,
    ].join('|');
    expect(sent.vnp_SecureHash).toBe(createHmac('sha512', SECRET).update(data).digest('hex'));
  });

  it.each(['tampered', 'other-merchant', 'other-reference', 'not-found', 'rate-limit', 'not-json'])('rejects %s responses without inventing payment failure', async (kind) => {
    let body: string;
    if (kind === 'not-json') body = '<html>Gateway error</html>';
    else {
      const result = signedResponse(
        kind === 'other-merchant' ? { vnp_TmnCode: 'OTHER' } :
        kind === 'other-reference' ? { vnp_TxnRef: 'OTHER' } :
        kind === 'not-found' ? { vnp_ResponseCode: '91' } :
        kind === 'rate-limit' ? { vnp_ResponseCode: '94' } : {},
      );
      if (kind === 'tampered') result.vnp_Amount = '1';
      body = JSON.stringify(result);
    }
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(body));
    await expect(makeService().queryTransaction('12T1700000000000', '20231115061320', '127.0.0.1'))
      .rejects.toThrow();
  });

  it('surfaces gateway connection failure', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    await expect(makeService().queryTransaction('12T1700000000000', '20231115061320', '127.0.0.1'))
      .rejects.toThrow('Đơn vẫn được giữ nguyên');
  });
});

describe('VnpayService', () => {
  it('formats dates in GMT+7 regardless of server timezone', () => {
    // 2026-11-13T03:04:05Z = 10:04:05 giờ Việt Nam
    expect(VnpayService.formatDate(new Date('2026-11-13T03:04:05Z'))).toBe(
      '20261113100405',
    );
  });

  it('builds a signed payment URL with sorted, encoded params', () => {
    const service = makeService();
    const url = service.buildPaymentUrl({
      txnRef: '12T1700000000000',
      amount: 75000,
      orderInfo: 'Thanh toan don hang ORD-20261113-0012',
      ipAddr: '127.0.0.1',
      now: new Date('2026-11-13T03:04:05Z'),
    });

    const [base, query] = url.split('?');
    expect(base).toBe('https://sandbox.vnpayment.vn/paymentv2/vpcpay.html');

    const [signData, hashPart] = query.split('&vnp_SecureHash=');
    expect(signData).toContain('vnp_Amount=7500000');
    expect(signData).toContain('vnp_OrderInfo=Thanh+toan+don+hang+ORD-20261113-0012');
    expect(signData).toContain(
      'vnp_ReturnUrl=http%3A%2F%2Flocalhost%3A3000%2Fcheckout%2Fvnpay-return',
    );
    expect(signData).toContain('vnp_ExpireDate=20261113101905');

    const keys = signData.split('&').map((pair) => pair.split('=')[0]);
    expect(keys).toEqual([...keys].sort());

    const expected = createHmac('sha512', SECRET).update(signData).digest('hex');
    expect(hashPart).toBe(expected);
  });

  it('accepts a correctly signed callback and rejects a tampered one', () => {
    const service = makeService();
    const params: Record<string, string> = {
      vnp_Amount: '7500000',
      vnp_BankCode: 'NCB',
      vnp_OrderInfo: 'Thanh toan don hang ORD-20261113-0012',
      vnp_ResponseCode: '00',
      vnp_TmnCode: 'TESTCODE',
      vnp_TransactionNo: '14226112',
      vnp_TransactionStatus: '00',
      vnp_TxnRef: '12T1700000000000',
    };
    const hash = createHmac('sha512', SECRET)
      .update(VnpayService.buildSignData(params))
      .digest('hex');

    expect(
      service.verify({ ...params, vnp_SecureHashType: 'HmacSHA512', vnp_SecureHash: hash })
        .valid,
    ).toBe(true);
    expect(
      service.verify({ ...params, vnp_Amount: '100', vnp_SecureHash: hash }).valid,
    ).toBe(false);
    expect(service.verify(params).valid).toBe(false);
  });
});
