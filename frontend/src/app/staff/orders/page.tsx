'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AUTH_TOKEN_KEY, getStaffOrders, OrderHistoryEntry, startPreparing } from '@/lib/api';

const formatPrice = (price: number) =>
  new Intl.NumberFormat('vi-VN').format(price) + 'đ';

export default function StaffOrdersPage() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [orders, setOrders] = useState<OrderHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [preparingId, setPreparingId] = useState<number | null>(null);
  const [error, setError] = useState('');

  const loadOrders = useCallback(async (token: string) => {
    setLoading(true);
    setError('');
    try {
      setOrders(await getStaffOrders(token));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không thể tải danh sách đơn của quán.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const savedToken = window.sessionStorage.getItem(AUTH_TOKEN_KEY);
      if (!savedToken) {
        router.replace('/login?next=/staff/orders');
        return;
      }
      setToken(savedToken);
      void loadOrders(savedToken);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOrders, router]);

  async function handlePrepare(order: OrderHistoryEntry) {
    if (!window.confirm(`Bắt đầu pha chế đơn ${order.code}? Khách sẽ không thể hủy đơn sau bước này.`)) {
      return;
    }
    setPreparingId(order.orderId);
    setError('');
    try {
      const result = await startPreparing(token, order.orderId);
      setOrders((current) => current.map((item) =>
        item.orderId === result.orderId ? { ...item, status: result.status, canCancel: false } : item,
      ));
    } catch (prepareError) {
      setError(prepareError instanceof Error ? prepareError.message : 'Không thể bắt đầu pha chế.');
    } finally {
      setPreparingId(null);
    }
  }

  if (!token) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50">
        Đang kiểm tra đăng nhập...
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <section className="mx-auto max-w-3xl">
        <Link href="/orders" className="text-sm font-medium text-amber-700 hover:underline">
          ← Lịch sử đơn hàng
        </Link>
        <header className="my-6 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Quản lý đơn hàng</h1>
            <p className="mt-2 text-sm text-gray-600">
              Chỉ bắt đầu pha chế khi đơn đã thanh toán. Đơn đang pha chế không được hủy.
            </p>
          </div>
          <button
            type="button"
            disabled={loading || preparingId !== null}
            onClick={() => void loadOrders(token)}
            className="shrink-0 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-800 disabled:opacity-50"
          >
            Làm mới
          </button>
        </header>
        {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p>}
        {loading ? (
          <p role="status" className="text-gray-600">Đang tải đơn hàng...</p>
        ) : (
          <div className="space-y-4">
            {!error && orders.length === 0 && (
              <p className="rounded-xl bg-white p-6 text-gray-600">Chưa có đơn đã thanh toán hoặc đang pha chế.</p>
            )}
            {!error && orders.map((order) => (
              <article key={order.orderId} className="rounded-xl bg-white p-5 shadow-sm">
                <header className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-semibold text-gray-900">{order.code}</h2>
                  <span className={`rounded-full px-3 py-1 text-sm ${order.status === 'PAID' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'}`}>
                    {order.status === 'PAID' ? 'Đã thanh toán' : order.status === 'PREPARING' ? 'Đang pha chế' : order.status}
                  </span>
                </header>
                <ul className="my-4 space-y-2 text-sm text-gray-700">
                  {order.items.map((item, index) => (
                    <li key={`${item.productId}-${index}`}>
                      {item.name} · Size {item.size} × {item.quantity}
                      {item.toppings.length > 0 && ` · ${item.toppings.join(', ')}`}
                    </li>
                  ))}
                </ul>
                <footer className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-semibold text-amber-800">Tổng tiền: {formatPrice(order.total)}</p>
                  {order.status === 'PAID' && (
                    <button
                      type="button"
                      disabled={preparingId !== null}
                      onClick={() => void handlePrepare(order)}
                      className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      {preparingId === order.orderId ? 'Đang cập nhật...' : 'Bắt đầu pha chế'}
                    </button>
                  )}
                </footer>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
