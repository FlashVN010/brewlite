import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from '../src/orders/orders.service';

describe('OrdersService', () => {
  let service: OrdersService;
  const quantity = new Prisma.Decimal('10.125');
  const order = {
    id: 12, userId: 7, status: 'PENDING',
    ingredients: [{ ingredientId: 1, quantity }],
  };
  const tx = {
    order: { findUnique: jest.fn(), updateMany: jest.fn() },
    payment: { findFirst: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
    user: { updateMany: jest.fn() },
    ingredient: { update: jest.fn() },
  };
  const prisma = {
    order: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((callback) => callback(tx));
    tx.order.findUnique.mockResolvedValue(order);
    tx.order.updateMany.mockResolvedValue({ count: 1 });
    tx.payment.findFirst.mockResolvedValue(null);
    tx.payment.findMany.mockResolvedValue([]);
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.STAFF });
    prisma.order.updateMany.mockResolvedValue({ count: 1 });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<OrdersService>(OrdersService);
  });

  it('returns only the authenticated user orders, newest first', async () => {
    const createdAt = new Date('2026-10-27T10:00:00.000Z');
    prisma.order.findMany.mockResolvedValue([
      {
        id: 12,
        status: 'PENDING',
        total: 45000,
        createdAt,
        items: [
          {
            productId: 3,
            product: {
              name: 'Cappuccino',
              imageUrl: '/images/cappuccino.jpg',
            },
            size: 'M',
            toppings: 'tran-chau',
            qty: 1,
            lineTotal: 45000,
          },
        ],
        payments: [],
      },
    ]);

    await expect(service.findMyOrders(7)).resolves.toEqual([
      {
        orderId: 12,
        code: 'ORD-20261027-0012',
        status: 'PENDING',
        canCancel: true,
        total: 45000,
        items: [
          {
            productId: 3,
            name: 'Cappuccino',
            imageUrl: '/images/cappuccino.jpg',
            size: 'M',
            toppings: ['tran-chau'],
            quantity: 1,
            lineTotal: 45000,
          },
        ],
        payments: [],
        createdAt: createdAt.toISOString(),
      },
    ]);
    expect(prisma.order.findMany).toHaveBeenCalledWith({
      where: { userId: 7 },
      orderBy: { createdAt: 'desc' },
      include: {
        items: {
          include: {
            product: { select: { name: true, imageUrl: true } },
          },
        },
        payments: {
          select: { amount: true, method: true, createdAt: true, status: true, refundedAt: true },
        },
      },
    });
  });

  it('returns an empty list when the user has no orders', async () => {
    prisma.order.findMany.mockResolvedValue([]);

    await expect(service.findMyOrders(7)).resolves.toEqual([]);
  });

  it.each(['PENDING', 'PAYMENT_FAILED'])('cancels an owned %s order and restores its reserved ingredients', async (status) => {
    tx.order.findUnique.mockResolvedValue({ ...order, status });
    await expect(service.cancelMyOrder(12, 7)).resolves.toEqual({ orderId: 12, status: 'CANCELLED' });
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 12, userId: 7, status },
      data: { status: 'CANCELLED' },
    });
    expect(tx.ingredient.update).toHaveBeenCalledTimes(1);
    expect(tx.ingredient.update).toHaveBeenCalledWith({
      where: { id: 1 }, data: { stock: { increment: quantity } },
    });
  });

  it('rejects cancellation of another user order without writing anything', async () => {
    await expect(service.cancelMyOrder(12, 8)).rejects.toThrow(ForbiddenException);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('rejects unknown orders', async () => {
    tx.order.findUnique.mockResolvedValue(null);
    await expect(service.cancelMyOrder(999, 7)).rejects.toThrow(NotFoundException);
  });

  it.each(['PREPARING', 'READY', 'COMPLETED'])('does not cancel a %s order', async (status) => {
    tx.order.findUnique.mockResolvedValue({ ...order, status });
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('does not restore inventory again for an already cancelled order', async () => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'CANCELLED' });
    await expect(service.cancelMyOrder(12, 7)).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('replays a concurrent cancellation without restoring inventory twice', async () => {
    tx.order.findUnique.mockResolvedValueOnce(order).mockResolvedValueOnce({ ...order, status: 'CANCELLED' });
    tx.order.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.cancelMyOrder(12, 7)).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('rejects an order paid concurrently without restoring inventory', async () => {
    tx.order.findUnique.mockResolvedValueOnce(order).mockResolvedValueOnce({ ...order, status: 'PAID' });
    tx.order.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it.each(['PENDING', 'PAID'])('rejects cancellation when a %s payment exists', async (status) => {
    tx.payment.findMany.mockResolvedValue([{ status }]);
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it.each(['CARD', 'WALLET', 'VNPAY'])('simulates a refund for a paid %s order and reverses loyalty and inventory', async (method) => {
    const refundedAt = new Date('2026-11-30T01:00:00.000Z');
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'PAID', total: 45000 });
    tx.payment.findMany.mockResolvedValue([
      { id: 8, status: 'PAID', amount: 45000, method, loyaltyApplied: true },
    ]);
    tx.payment.findFirst.mockResolvedValue({ amount: 45000, refundedAt });
    await expect(service.cancelMyOrder(12, 7)).resolves.toEqual({
      orderId: 12, status: 'CANCELLED', refundedAmount: 45000, refundedAt: refundedAt.toISOString(),
    });
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 12, userId: 7, status: 'PAID' }, data: { status: 'CANCELLED' },
    });
    expect(tx.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 8, status: 'PAID' },
      data: {
        status: 'REFUNDED', refundedAt: expect.any(Date),
        reason: 'Hoàn tiền giả lập do khách hủy đơn; không trả tiền thật', loyaltyApplied: false,
      },
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 7, loyaltyPoints: { gte: 4 } }, data: { loyaltyPoints: { decrement: 4 } },
    });
    expect(tx.ingredient.update).toHaveBeenCalledTimes(1);
  });

  it('replays a refunded cancellation without refunding or revoking points twice', async () => {
    const refundedAt = new Date('2026-11-30T01:00:00.000Z');
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'CANCELLED' });
    tx.payment.findFirst.mockResolvedValue({ amount: 45000, refundedAt });
    await expect(service.cancelMyOrder(12, 7)).resolves.toMatchObject({
      refundedAmount: 45000, refundedAt: refundedAt.toISOString(),
    });
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('does not revoke points that were never awarded', async () => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'PAID', total: 45000 });
    tx.payment.findMany.mockResolvedValue([
      { id: 8, status: 'PAID', amount: 45000, method: 'CARD', loyaltyApplied: false },
    ]);
    tx.payment.findFirst.mockResolvedValue({ amount: 45000, refundedAt: new Date() });
    await service.cancelMyOrder(12, 7);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('rejects refunds for an unsupported payment method', async () => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'PAID', total: 45000 });
    tx.payment.findMany.mockResolvedValue([
      { id: 8, status: 'PAID', amount: 45000, method: 'UNKNOWN', loyaltyApplied: true },
    ]);
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('does not refund VNPAY when preparation wins a concurrent cancellation', async () => {
    tx.order.findUnique.mockResolvedValueOnce({ ...order, status: 'PAID', total: 45000 })
      .mockResolvedValueOnce({ ...order, status: 'PREPARING' });
    tx.order.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('rejects a paid order without matching payment evidence', async () => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'PAID', total: 45000 });
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('stops restoration if loyalty reversal cannot be applied', async () => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'PAID', total: 45000 });
    tx.payment.findMany.mockResolvedValue([
      { id: 8, status: 'PAID', amount: 45000, method: 'CARD', loyaltyApplied: true },
    ]);
    tx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.cancelMyOrder(12, 7)).rejects.toThrow(ConflictException);
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('allows only staff to start preparing an order', async () => {
    await expect(service.startPreparing(12, 7)).resolves.toEqual({ orderId: 12, status: 'PREPARING' });
    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: { id: 12, status: 'PAID' }, data: { status: 'PREPARING' },
    });
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.CUSTOMER });
    prisma.order.updateMany.mockClear();
    await expect(service.startPreparing(12, 7)).rejects.toThrow(ForbiddenException);
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects staff access to the order queue for a customer', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.CUSTOMER });
    await expect(service.findStaffOrders(7)).rejects.toThrow(ForbiddenException);
    expect(prisma.order.findMany).not.toHaveBeenCalled();
  });

  it('lists only paid and preparing orders for staff', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    await expect(service.findStaffOrders(7)).resolves.toEqual([]);
    expect(prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: { in: ['PAID', 'PREPARING'] } },
    }));
  });

  it('does not revive an order cancelled before preparation', async () => {
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValue({ status: 'CANCELLED' });
    await expect(service.startPreparing(12, 7)).rejects.toThrow(ConflictException);
  });

  it('replays preparation and rejects a missing order', async () => {
    prisma.order.updateMany.mockResolvedValue({ count: 0 });
    prisma.order.findUnique.mockResolvedValueOnce({ status: 'PREPARING' }).mockResolvedValueOnce(null);
    await expect(service.startPreparing(12, 7)).resolves.toMatchObject({ status: 'PREPARING' });
    await expect(service.startPreparing(999, 7)).rejects.toThrow(NotFoundException);
  });

  it.each([
    ['PAID', 'CARD', 'PAID', true],
    ['PAID', 'VNPAY', 'PAID', true],
    ['PENDING', 'VNPAY', 'PENDING', false],
    ['PREPARING', 'CARD', 'PAID', false],
    ['PREPARING', 'VNPAY', 'PAID', false],
    ['READY', 'VNPAY', 'PAID', false],
    ['COMPLETED', 'VNPAY', 'PAID', false],
  ])('exposes cancellation eligibility for %s / %s / %s', async (status, method, paymentStatus, canCancel) => {
    prisma.order.findMany.mockResolvedValue([{
      id: 12, status, total: 45000, createdAt: new Date(), items: [],
      payments: [{ amount: 45000, method, status: paymentStatus, createdAt: new Date(), refundedAt: null }],
    }]);
    await expect(service.findMyOrders(7)).resolves.toEqual([
      expect.objectContaining({ canCancel }),
    ]);
  });
});
