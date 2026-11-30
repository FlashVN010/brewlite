import assert from 'node:assert/strict';
import test from 'node:test';
import { canPayOrder, OrderHistoryEntry } from '../src/lib/api';

const order: OrderHistoryEntry = {
  orderId: 1,
  code: 'ORD-20261130-0001',
  status: 'PENDING',
  canCancel: true,
  total: 45000,
  items: [],
  payments: [],
  createdAt: '2026-11-30T00:00:00.000Z',
};

test('allows an unpaid order and a failed payment to resume', () => {
  assert.equal(canPayOrder(order), true);
  assert.equal(canPayOrder({
    ...order,
    status: 'PAYMENT_FAILED',
    payments: [{ amount: 45000, method: 'CARD', createdAt: order.createdAt, status: 'PAYMENT_FAILED', refundedAt: null }],
  }), true);
});

test('does not resume cancelled or already processed orders', () => {
  for (const status of ['CANCELLED', 'PAID', 'PREPARING', 'READY', 'COMPLETED']) {
    assert.equal(canPayOrder({ ...order, status }), false);
  }
});

test('resumes a single pending VNPAY payment but rejects paid or inconsistent attempts', () => {
  const pending = { amount: 45000, method: 'VNPAY', createdAt: order.createdAt, status: 'PENDING', refundedAt: null };
  assert.equal(canPayOrder({ ...order, payments: [pending] }), true);
  for (const payments of [
    [{ ...pending, status: 'PAID' }],
    [{ ...pending, method: 'CARD' }],
    [{ ...pending, amount: 1 }],
    [pending, pending],
    [pending, { ...pending, status: 'PAID' }],
  ]) {
    assert.equal(canPayOrder({
      ...order,
      payments,
    }), false);
  }
});
