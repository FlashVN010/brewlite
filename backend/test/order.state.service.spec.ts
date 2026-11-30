import { describe, it, expect, beforeEach } from '@jest/globals';
import { OrderStateService } from '../src/orders/order.state.service';
import { InvalidTransitionError } from '../src/orders/order-state.error';

describe('OrderStateService', () => {
  let service: OrderStateService;

  beforeEach(() => {
    service = new OrderStateService({} as any);
  });

  // 1. Test case hợp lệ
  it('cho phép chuyển từ PENDING sang PAID', () => {
    expect(() => service.assertTransition('PENDING', 'PAID')).not.toThrow();
  });

  it('allows PAID to enter PREPARING', () => {
    expect(() => service.assertTransition('PAID', 'PREPARING')).not.toThrow();
  });

  it('does not cancel an order that is already PREPARING', () => {
    expect(() => service.assertTransition('PREPARING', 'CANCELLED')).toThrow(
      InvalidTransitionError,
    );
  });

  // 2. Test 3 case KHÔNG hợp lệ
  it('ném lỗi khi chuyển từ COMPLETED sang PAID', () => {
    expect(() => service.assertTransition('COMPLETED', 'PAID')).toThrow(
      InvalidTransitionError,
    );
  });

  it('ném lỗi khi chuyển từ CANCELLED sang PREPARING', () => {
    expect(() => service.assertTransition('CANCELLED', 'PREPARING')).toThrow(
      InvalidTransitionError,
    );
  });

  it('ném lỗi khi chuyển từ READY sang PENDING', () => {
    expect(() => service.assertTransition('READY', 'PENDING')).toThrow(
      InvalidTransitionError,
    );
  });
});