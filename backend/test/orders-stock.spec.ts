import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from '../src/orders/orders.service';

describe('Ingredient inventory', () => {
  let service: OrdersService;
  const decimal = (value: number) => new Prisma.Decimal(value);
  const tx = {
    productRecipe: { findMany: jest.fn() },
    topping: { findMany: jest.fn() },
    ingredient: { findMany: jest.fn(), updateMany: jest.fn() },
    order: { create: jest.fn() },
  };
  const prisma = {
    product: { findMany: jest.fn() },
    promotion: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  const dto = { items: [{ productId: 1, size: 'S' as const, quantity: 1 }] };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.product.findMany.mockResolvedValue([{ id: 1, name: 'Coffee', price: 35000 }]);
    prisma.$transaction.mockImplementation((callback) => callback(tx));
    tx.productRecipe.findMany.mockResolvedValue([
      { productId: 1, size: 'S', ingredients: [{ ingredientId: 1, quantity: decimal(10.125) }] },
      { productId: 1, size: 'M', ingredients: [{ ingredientId: 1, quantity: decimal(20) }] },
    ]);
    tx.topping.findMany.mockResolvedValue([
      { code: 'kem', ingredients: [{ ingredientId: 1, quantity: decimal(0.375) }] },
    ]);
    tx.ingredient.findMany.mockResolvedValue([{ id: 1, name: 'Milk', stock: decimal(100) }]);
    tx.ingredient.updateMany.mockResolvedValue({ count: 1 });
    tx.order.create.mockImplementation(({ data }) => Promise.resolve({
      id: 101, createdAt: new Date(), status: 'PENDING', total: data.total,
      items: data.items.create.map((item: { productId: number }) => ({
        ...item, product: { name: 'Coffee' },
      })),
    }));
    const module = await Test.createTestingModule({
      providers: [OrdersService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(OrdersService);
  });

  it('rejects insufficient ingredients before creating an order', async () => {
    tx.ingredient.findMany.mockResolvedValue([{ id: 1, name: 'Milk', stock: decimal(10) }]);
    await expect(service.createOrder(dto, 1)).rejects.toThrow(BadRequestException);
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('aggregates repeated products, sizes and toppings with decimal precision', async () => {
    await service.createOrder({
      items: [
        { productId: 1, size: 'S', quantity: 2, toppings: ['kem'] },
        { productId: 1, size: 'M', quantity: 1 },
      ],
    }, 1);
    expect(tx.ingredient.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: { id: 1, stock: { gte: decimal(41) } },
      data: { stock: { decrement: decimal(41) } },
    });
    expect(tx.order.create.mock.calls[0][0].data.ingredients.create).toEqual([
      { ingredientId: 1, quantity: decimal(41) },
    ]);
  });

  it('allows only one competing reservation when the conditional update loses a race', async () => {
    tx.ingredient.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const results = await Promise.allSettled([
      service.createOrder(dto, 1), service.createOrder(dto, 2),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status !== 'rejected') throw new Error('Expected a rejected reservation');
    expect(failure.reason).toBeInstanceOf(ConflictException);
  });

  it.each(['recipe', 'topping'])('rejects a missing %s recipe', async (missing) => {
    if (missing === 'recipe') tx.productRecipe.findMany.mockResolvedValue([]);
    else tx.topping.findMany.mockResolvedValue([]);
    await expect(service.createOrder({
      items: [{ productId: 1, size: 'S', quantity: 1, toppings: ['kem'] }],
    }, 1)).rejects.toThrow(BadRequestException);
    expect(tx.ingredient.updateMany).not.toHaveBeenCalled();
  });

  it('rejects zero ingredient quantities rather than treating the drink as free stock', async () => {
    tx.productRecipe.findMany.mockResolvedValue([
      { productId: 1, size: 'S', ingredients: [{ ingredientId: 1, quantity: decimal(0) }] },
    ]);
    await expect(service.createOrder(dto, 1)).rejects.toThrow(BadRequestException);
    expect(tx.ingredient.updateMany).not.toHaveBeenCalled();
  });

  it('applies a started percentage promotion with no expiry', async () => {
    prisma.promotion.findUnique.mockResolvedValue({
      active: true, startsAt: new Date(0), expiresAt: null,
      minOrderAmount: 35000, discountPercent: 10,
    });
    const result = await service.createOrder({ ...dto, promoCode: 'WELCOME10' }, 1);
    expect(result.total).toBe(31500);
  });

  it.each([
    { startsAt: new Date('2099-01-01') },
    { expiresAt: new Date(0) },
    { minOrderAmount: 35001 },
    { discountPercent: 101 },
  ])('rejects an inapplicable promotion: %o', async (changes) => {
    prisma.promotion.findUnique.mockResolvedValue({
      active: true, startsAt: new Date(0), expiresAt: null,
      minOrderAmount: 0, discountPercent: 10, ...changes,
    });
    await expect(service.createOrder({ ...dto, promoCode: 'TEST' }, 1))
      .rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
