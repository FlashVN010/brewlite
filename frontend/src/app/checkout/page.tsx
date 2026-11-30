'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCartStore } from '@/store/cartStore';
import {
  AUTH_TOKEN_KEY,
  createOrder,
  CreatedOrder,
  createVnpayPayment,
  canPayOrder,
  getMyOrders,
} from '@/lib/api';

const formatPrice = (price: number) =>
  new Intl.NumberFormat('vi-VN').format(price) + 'đ';

function CheckoutContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const resumeCode = searchParams.get('order');
  const items = useCartStore((state) => state.items);
  const totalPrice = useCartStore((state) => state.totalPrice());
  const clearCart = useCartStore((state) => state.clearCart);
  const [token, setToken] = useState('');
  const [order, setOrder] = useState<CreatedOrder | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingOrder, setLoadingOrder] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      const savedToken = window.sessionStorage.getItem(AUTH_TOKEN_KEY);
      if (!savedToken) {
        const nextPath = resumeCode === null
          ? '/checkout'
          : `/checkout?order=${encodeURIComponent(resumeCode)}`;
        router.replace(`/login?next=${encodeURIComponent(nextPath)}`);
        return;
      }
      setToken(savedToken);
      setOrder(null);
      setError('');
      if (resumeCode === null) {
        setLoadingOrder(false);
        return;
      }
      setLoadingOrder(true);
      try {
        const orders = await getMyOrders(savedToken);
        if (!active) return;
        const existingOrder = orders.find((item) => item.code === resumeCode);
        if (!existingOrder) {
          throw new Error('Không tìm thấy đơn hàng của bạn.');
        }
        if (!canPayOrder(existingOrder)) {
          throw new Error('Đơn hàng không còn đủ điều kiện thanh toán tiếp. Vui lòng kiểm tra lịch sử đơn hàng.');
        }
        setOrder(existingOrder);
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Không thể tải đơn hàng.');
        }
      } finally {
        if (active) setLoadingOrder(false);
      }
    }, 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [resumeCode, router]);

  async function handleCreateOrder() {
    setError('');
    setSubmitting(true);
    try {
      const createdOrder = await createOrder(
        token,
        items.map((item) => ({
          productId: Number(item.productId),
          size: item.size,
          toppings: item.toppings,
          quantity: item.quantity,
        })),
        promoCode.trim() || undefined,
      );
      setOrder(createdOrder);
      clearCart();
      router.replace(`/checkout?order=${encodeURIComponent(createdOrder.code)}`);
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Không thể tạo đơn hàng.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePayment() {
    if (!order) return;
    setError('');
    setSubmitting(true);
    try {
      const { paymentUrl } = await createVnpayPayment(token, order.code);
      window.location.href = paymentUrl;
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Không thể thanh toán đơn hàng.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!token || loadingOrder || (resumeCode !== null && order?.code !== resumeCode && !error)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50">
        {!token ? 'Đang kiểm tra đăng nhập...' : 'Đang tải đơn hàng...'}
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <section className="mx-auto max-w-lg rounded-2xl bg-white p-6 shadow-sm">
        <Link href={resumeCode === null ? '/cart' : '/orders'} className="text-sm font-medium text-amber-700 hover:underline">
          {resumeCode === null ? '← Quay lại giỏ hàng' : '← Quay lại lịch sử đơn hàng'}
        </Link>
        <h1 className="mt-4 text-2xl font-bold text-gray-900">
          {order || resumeCode !== null ? 'Thanh toán đơn hàng' : 'Xác nhận đơn hàng'}
        </h1>

        {!order && resumeCode === null && items.length === 0 && (
          <div className="mt-6">
            <p className="text-gray-600">Giỏ hàng đang trống.</p>
            <Link href="/" className="mt-3 inline-block font-semibold text-amber-700 hover:underline">
              Quay lại menu
            </Link>
          </div>
        )}

        {!order && resumeCode === null && items.length > 0 && (
          <>
            <div className="mt-6 space-y-3">
              {items.map((item) => (
                <div
                  key={`${item.productId}-${item.size}-${item.toppings.join(',')}`}
                  className="flex items-center gap-3 border-b pb-3"
                >
                  <div className="relative h-14 w-14 overflow-hidden rounded-lg">
                    <Image src={item.imageUrl} alt={item.name} fill className="object-cover" />
                  </div>
                  <div className="flex-1">
                    <p className="font-medium">{item.name}</p>
                    <p className="text-sm text-gray-500">
                      Size {item.size} · {item.quantity} món
                    </p>
                  </div>
                  <p className="font-semibold">
                    {formatPrice(item.unitPrice * item.quantity)}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-5 flex justify-between text-lg font-bold">
              <span>Tạm tính</span>
              <span className="text-amber-700">{formatPrice(totalPrice)}</span>
            </div>
            <label className="mt-5 block text-sm font-medium text-gray-700">
              Mã khuyến mãi
              <input
                type="text"
                value={promoCode}
                onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
                placeholder="Ví dụ: WELCOME10"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 uppercase outline-none focus:border-amber-600"
                maxLength={50}
              />
              <span className="mt-1 block text-xs font-normal text-gray-500">
                Mã sẽ được kiểm tra khi bạn xác nhận đơn hàng.
              </span>
            </label>
            <button
              type="button"
              onClick={handleCreateOrder}
              disabled={submitting}
              className="mt-6 w-full rounded-lg bg-amber-600 py-3 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {submitting ? 'Đang tạo đơn...' : 'Xác nhận đặt hàng'}
            </button>
          </>
        )}

        {order && (
          <div className="mt-6 space-y-4">
            <p className="text-gray-700">
              Mã đơn: <strong>{order.code}</strong>
            </p>
            <p className="text-gray-700">
              Tổng tiền: <strong>{formatPrice(order.total)}</strong>
            </p>
            <p className="text-sm font-medium text-gray-700">
              Phương thức thanh toán: VNPAY (ATM, QR, thẻ quốc tế)
            </p>
            <p className="text-xs text-gray-500">
              Bạn sẽ được chuyển sang cổng thanh toán VNPAY để hoàn tất.
            </p>
            <button
              type="button"
              onClick={handlePayment}
              disabled={submitting}
              className="w-full rounded-lg bg-amber-600 py-3 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {submitting ? 'Đang chuyển sang VNPAY...' : 'Thanh toán qua VNPAY'}
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={
      <main className="flex min-h-screen items-center justify-center bg-gray-50">
        Đang tải trang thanh toán...
      </main>
    }>
      <CheckoutContent />
    </Suspense>
  );
}
