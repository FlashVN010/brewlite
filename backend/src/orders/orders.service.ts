import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma, UserRole } from '@prisma/client';
import { CreateOrderDto } from './dto/create-order.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { reserveIngredients } from './ingredient-stock';

// Phụ thu size (đang theo code cũ, cần thống nhất với frontend, xem ghi chú bên dưới)
const SIZE_EXTRA_PRICE: Record<string, number> = { S: 0, M: 5000, L: 10000 };

// Giá topping, 5.000đ / loại
const TOPPING_PRICE: Record<string, number> = {
  'tran-chau': 5000,
  kem: 5000,
  pudding: 5000,
};

const has = (obj: object, key: string) =>
  Object.prototype.hasOwnProperty.call(obj, key);

const CUSTOMER_CANCELLABLE_STATUSES: OrderStatus[] = ['PENDING', 'PAYMENT_FAILED', 'PAID'];
const SIMULATED_REFUND_METHODS = ['CARD', 'WALLET', 'VNPAY'];

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  async findMyOrders(userId: number) {
    return this.listOrders({ userId });
  }

  async findStaffOrders(userId: number) {
    await this.assertStaff(userId);
    return this.listOrders({ status: { in: ['PAID', 'PREPARING'] } });
  }

  async startPreparing(orderId: number, userId: number) {
    await this.assertStaff(userId);
    const updated = await this.prisma.order.updateMany({
      where: { id: orderId, status: 'PAID' },
      data: { status: 'PREPARING' },
    });
    if (updated.count === 1) {
      return { orderId, status: OrderStatus.PREPARING };
    }
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Đơn hàng không tồn tại');
    if (order.status === 'PREPARING') {
      return { orderId, status: OrderStatus.PREPARING };
    }
    throw new ConflictException('Chỉ có thể bắt đầu pha chế đơn đã thanh toán và chưa bị hủy');
  }

  private async assertStaff(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (user?.role !== UserRole.STAFF) {
      throw new ForbiddenException('Chỉ nhân viên quán được quản lý đơn hàng');
    }
  }

  private async listOrders(where: Prisma.OrderWhereInput) {
    const orders = await this.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        items: {
          include: { product: { select: { name: true, imageUrl: true } } },
        },
        payments: {
          select: {
            amount: true,
            method: true,
            createdAt: true,
            status: true,
            refundedAt: true,
          },
        },
      },
    });

    return orders.map((order) => ({
      orderId: order.id,
      code: this.formatCode(order.id, order.createdAt),
      status: order.status,
      canCancel: CUSTOMER_CANCELLABLE_STATUSES.includes(order.status) &&
        !order.payments.some((payment) => payment.status === 'PENDING') &&
        (order.status === 'PAID'
          ? order.payments.filter((payment) => payment.status === 'PAID').length === 1 &&
            order.payments.some((payment) => payment.status === 'PAID' &&
              SIMULATED_REFUND_METHODS.includes(payment.method) && payment.amount === order.total &&
              payment.amount > 0)
          : !order.payments.some((payment) => payment.status === 'PAID')),
      total: order.total,
      items: order.items.map((item) => ({
        productId: item.productId,
        name: item.product.name,
        imageUrl: item.product.imageUrl,
        size: item.size,
        toppings: item.toppings ? item.toppings.split(',') : [],
        quantity: item.qty,
        lineTotal: item.lineTotal,
      })),
      payments: order.payments,
      createdAt: order.createdAt.toISOString(),
    }));
  }

  async cancelMyOrder(orderId: number, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { ingredients: { orderBy: { ingredientId: 'asc' } } },
      });
      if (!order) {
        throw new NotFoundException('Đơn hàng không tồn tại');
      }
      if (order.userId !== userId) {
        throw new ForbiddenException('Bạn không có quyền hủy đơn hàng này');
      }
      const response = { orderId: order.id, status: OrderStatus.CANCELLED };
      if (order.status === 'CANCELLED') {
        return this.cancelledResponse(tx, order.id);
      }
      if (!CUSTOMER_CANCELLABLE_STATUSES.includes(order.status)) {
        throw new ConflictException('Không thể hủy đơn đã bắt đầu pha chế hoặc đã hoàn tất');
      }

      // Lock the order before checking payments or restoring stock.
      const updated = await tx.order.updateMany({
        where: { id: order.id, userId, status: order.status },
        data: { status: 'CANCELLED' },
      });
      if (updated.count === 0) {
        const current = await tx.order.findUnique({ where: { id: order.id } });
        if (current?.status === 'CANCELLED') {
          return this.cancelledResponse(tx, order.id);
        }
        throw new ConflictException('Trạng thái đơn đã thay đổi, không thể hủy');
      }
      const payments = await tx.payment.findMany({
        where: { orderId: order.id, status: { in: ['PENDING', 'PAID'] } },
      });
      if (payments.some((payment) => payment.status === 'PENDING')) {
        throw new ConflictException('Đơn đang chờ kết quả thanh toán. Vui lòng chờ hoặc liên hệ quán.');
      }
      const paidPayments = payments.filter((payment) => payment.status === 'PAID');
      if (order.status === 'PAID') {
        const payment = paidPayments[0];
        if (paidPayments.length !== 1 || !Number.isFinite(payment.amount) ||
            payment.amount !== order.total || payment.amount <= 0) {
          throw new ConflictException('Dữ liệu thanh toán không khớp, vui lòng liên hệ quán để hoàn tiền');
        }
        if (!SIMULATED_REFUND_METHODS.includes(payment.method)) {
          throw new ConflictException('Phương thức thanh toán không hỗ trợ hoàn tiền giả lập, vui lòng liên hệ quán.');
        }
        const refunded = await tx.payment.updateMany({
          where: { id: payment.id, status: 'PAID' },
          data: {
            status: 'REFUNDED',
            refundedAt: new Date(),
            reason: 'Hoàn tiền giả lập do khách hủy đơn; không trả tiền thật',
            loyaltyApplied: false,
          },
        });
        if (refunded.count !== 1) {
          throw new ConflictException('Giao dịch đã thay đổi, không thể hoàn tiền');
        }
        const points = payment.loyaltyApplied ? Math.floor(payment.amount / 10000) : 0;
        if (points > 0) {
          const user = await tx.user.updateMany({
            where: { id: userId, loyaltyPoints: { gte: points } },
            data: { loyaltyPoints: { decrement: points } },
          });
          if (user.count !== 1) {
            throw new ConflictException('Không thể thu hồi điểm thưởng của đơn, vui lòng liên hệ quán');
          }
        }
      } else if (paidPayments.length > 0) {
        throw new ConflictException('Đơn đã thanh toán, vui lòng tải lại lịch sử đơn hàng');
      }
      for (const ingredient of order.ingredients) {
        if (ingredient.quantity.lte(0)) {
          throw new ConflictException('Định lượng giữ kho không hợp lệ, vui lòng liên hệ quán');
        }
        await tx.ingredient.update({
          where: { id: ingredient.ingredientId },
          data: { stock: { increment: ingredient.quantity } },
        });
      }
      return order.status === 'PAID' ? this.cancelledResponse(tx, order.id) : response;
    });
  }

  private async cancelledResponse(tx: Prisma.TransactionClient, orderId: number) {
    const payment = await tx.payment.findFirst({
      where: { orderId, status: 'REFUNDED' },
      select: { amount: true, refundedAt: true },
    });
    const response = { orderId, status: OrderStatus.CANCELLED };
    if (!payment) return response;
    const refundedAt = payment.refundedAt;
    if (!refundedAt) {
      throw new ConflictException('Thiếu thông tin hoàn tiền, vui lòng liên hệ quán');
    }
    return { ...response, refundedAmount: payment.amount, refundedAt: refundedAt.toISOString() };
  }

  async createOrder(dto: CreateOrderDto, userId: number =1 ) {
    // 1. Lấy tất cả sản phẩm cần thiết bằng 1 truy vấn (thay vì N truy vấn)
    const ids = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids } },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    // 2. Tự tính tiền ở server, không tin bất kỳ giá nào từ client
    let orderTotal = 0;
    const itemsData = dto.items.map((item) => {
      const product = productMap.get(item.productId);
      if (!product) {
        throw new BadRequestException(`productId ${item.productId} không tồn tại`);
      }
      if (!has(SIZE_EXTRA_PRICE, item.size)) {
        throw new BadRequestException(`Size "${item.size}" không hợp lệ`);
      }

      const toppings = item.toppings ?? [];
      let toppingsPrice = 0;
      for (const t of toppings) {
        if (!has(TOPPING_PRICE, t)) {
          throw new BadRequestException(`Topping "${t}" không hợp lệ`);
        }
        toppingsPrice += TOPPING_PRICE[t];
      }

      const unitPrice = product.price + SIZE_EXTRA_PRICE[item.size] + toppingsPrice;
      const lineTotal = unitPrice * item.quantity;
      orderTotal += lineTotal;

      return {
        productId: product.id,
        size: item.size,
        toppings: toppings.length ? toppings.join(',') : null, // schema: String?
        qty: item.quantity,                                     // schema: qty
        lineTotal,
      };
    });

    // 3. Transaction: trừ kho + tạo đơn, lỗi giữa chừng thì hoàn tác tất cả
    // Áp dụng mã giảm giá (Promotion) nếu người dùng truyền promoCode
    if (dto.promoCode) {
      const promo = await this.prisma.promotion.findUnique({
        where: { code: dto.promoCode },
      });

      const now = new Date();
      if (
        !promo || !promo.active || promo.startsAt > now ||
        (promo.expiresAt !== null && promo.expiresAt <= now)
      ) {
        throw new BadRequestException('Mã giảm giá không hợp lệ hoặc đã hết hạn');
      }

      if (orderTotal < promo.minOrderAmount) {
        throw new BadRequestException(
          `Đơn hàng phải tối thiểu ${promo.minOrderAmount.toLocaleString('vi-VN')}đ để áp dụng mã này`,
        );
      }

      if (!Number.isFinite(promo.discountPercent) ||
          promo.discountPercent < 0 || promo.discountPercent > 100) {
        throw new BadRequestException('Phần trăm giảm giá không hợp lệ');
      }
      orderTotal -= (orderTotal * promo.discountPercent) / 100;
    }
    const order = await this.prisma.$transaction(async (tx) => {
      const ingredients = await reserveIngredients(tx, itemsData);

      return tx.order.create({
        data: {
          userId,
          status: 'PENDING',
          total: orderTotal,
          items: { create: itemsData },
          ingredients: { create: ingredients },
        },
        include: { items: { include: { product: { select: { name: true } } } } },
      });
    });

    // 4. Trả về dạng response gọn cho frontend
    return {
      orderId: order.id,
      code: this.formatCode(order.id, order.createdAt),
      status: order.status,
      total: order.total,
      items: order.items.map((i) => ({
        productId: i.productId,
        name: i.product.name,
        size: i.size,
        toppings: i.toppings ? i.toppings.split(',') : [],
        quantity: i.qty,
        lineTotal: i.lineTotal,
      })),
      createdAt: order.createdAt.toISOString(),
    };
  }

  // Mã hiển thị ORD-YYYYMMDD-XXXX, suy ra từ id nên không bị trùng khi restart
  private formatCode(id: number, createdAt: Date): string {
    const y = createdAt.getFullYear();
    const m = String(createdAt.getMonth() + 1).padStart(2, '0');
    const d = String(createdAt.getDate()).padStart(2, '0');
    return `ORD-${y}${m}${d}-${String(id).padStart(4, '0')}`;
  }
}