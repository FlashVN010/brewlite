import { Product } from '@/types/product';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
export const AUTH_TOKEN_KEY = 'brewlite-token';

let productsCache: Product[] | null = null;

async function parseResponse<T>(res: Response, defaultMessage: string): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | { message?: string | string[] }
      | null;
    const message = Array.isArray(body?.message)
      ? body.message.join(', ')
      : body?.message;
    throw new Error(message || defaultMessage);
  }
  return res.json() as Promise<T>;
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: { id: number; email: string };
}

export interface UserProfile {
  id: number;
  email: string;
  loyaltyPoints: number;
  role: 'CUSTOMER' | 'STAFF';
  createdAt: string;
}

export interface CreatedOrder {
  orderId: number;
  code: string;
  status: string;
  total: number;
}

export interface OrderHistoryItem {
  productId: number;
  name: string;
  imageUrl: string;
  size: 'S' | 'M' | 'L';
  toppings: string[];
  quantity: number;
  lineTotal: number;
}

export interface OrderHistoryEntry {
  orderId: number;
  code: string;
  status: string;
  canCancel: boolean;
  total: number;
  items: OrderHistoryItem[];
  payments: Array<{
    amount: number;
    method: string;
    createdAt: string;
    status: string;
    refundedAt: string | null;
  }>;
  createdAt: string;
}

export function canPayOrder(order: OrderHistoryEntry): boolean {
  if (order.status !== 'PENDING' && order.status !== 'PAYMENT_FAILED') return false;
  if (order.payments.some((payment) => payment.status === 'PAID')) return false;
  const pending = order.payments.filter((payment) => payment.status === 'PENDING');
  return pending.length === 0 ||
    (pending.length === 1 && pending[0].method === 'VNPAY' && pending[0].amount === order.total);
}

export async function reconcileVnpayPayment(token: string, orderCode: string): Promise<{
  orderCode: string;
  status: string;
  pending: boolean;
  message: string;
}> {
  const res = await fetch(`${API_URL}/payments/vnpay/reconcile`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId: orderCode }),
  });
  return parseResponse(res, 'Không thể kiểm tra thanh toán VNPAY.');
}

export async function register(email: string, password: string): Promise<void> {
  const res = await fetch(`${API_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  await parseResponse<unknown>(res, 'Không thể tạo tài khoản');
}

export async function login(
  email: string,
  password: string,
): Promise<AuthResponse> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return parseResponse<AuthResponse>(res, 'Không thể đăng nhập');
}

export async function createOrder(
  token: string,
  items: Array<{
    productId: number;
    size: 'S' | 'M' | 'L';
    toppings: string[];
    quantity: number;
  }>,
  promoCode?: string,
): Promise<CreatedOrder> {
  const res = await fetch(`${API_URL}/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ items, ...(promoCode ? { promoCode } : {}) }),
  });
  return parseResponse<CreatedOrder>(res, 'Không thể tạo đơn hàng');
}

export async function getMyProfile(token: string): Promise<UserProfile> {
  const res = await fetch(`${API_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  return parseResponse<UserProfile>(res, 'Không thể tải thông tin tài khoản');
}

export async function getMyOrders(token: string): Promise<OrderHistoryEntry[]> {
  const res = await fetch(`${API_URL}/orders/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  return parseResponse<OrderHistoryEntry[]>(
    res,
    'Không thể tải lịch sử đơn hàng',
  );
}

export async function cancelMyOrder(
  token: string,
  orderId: number,
): Promise<
  { orderId: number; status: 'CANCELLED' } |
  { orderId: number; status: 'CANCELLED'; refundedAmount: number; refundedAt: string }
> {
  const res = await fetch(`${API_URL}/orders/${orderId}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseResponse(res, 'Không thể hủy đơn hàng');
}

export async function getStaffOrders(token: string): Promise<OrderHistoryEntry[]> {
  const res = await fetch(`${API_URL}/orders/staff`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  return parseResponse(res, 'Không thể tải danh sách đơn của quán');
}

export async function startPreparing(
  token: string,
  orderId: number,
): Promise<{ orderId: number; status: 'PREPARING' }> {
  const res = await fetch(`${API_URL}/orders/${orderId}/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseResponse(res, 'Không thể bắt đầu pha chế');
}

export async function getProducts(): Promise<Product[]> {
  const res = await fetch(`${API_URL}/products`, { cache: 'no-store' });
  const products = await parseResponse<Product[]>(res, 'Không thể tải menu');
  productsCache = products;
  return products;
}

export async function getProductById(id: number): Promise<Product | null> {
  try {
    const res = await fetch(`${API_URL}/products/${id}`, { cache: 'no-store' });

    if (res.status === 404) {
      return findProductInCache(id);
    }

    const product = await parseResponse<Product>(res, 'Không thể tải chi tiết sản phẩm');

    if (productsCache) {
      const exists = productsCache.some((item) => item.id === product.id);
      if (!exists) {
        productsCache = [...productsCache, product];
      }
    } else {
      productsCache = [product];
    }

    return product;
  } catch {
    return findProductInCache(id);
  }
}

function findProductInCache(id: number): Product | null {
  if (productsCache) {
    return productsCache.find((product) => product.id === id) ?? null;
  }

  return null;
}

export type VnpayBankCode = 'VNPAYQR' | 'VNBANK' | 'INTCARD';

export async function createVnpayPayment(
  token: string,
  orderCode: string,
  bankCode?: VnpayBankCode,
): Promise<{ paymentUrl: string }> {
  const res = await fetch(`${API_URL}/payments/vnpay/create`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ orderId: orderCode, ...(bankCode ? { bankCode } : {}) }),
  });
  return parseResponse(res, 'Không thể tạo thanh toán VNPAY');
}

export interface VnpayReturnResult {
  valid: boolean;
  success: boolean;
  orderCode: string | null;
  responseCode: string | null;
  message: string;
}

/** Gửi nguyên query string VNPAY trả về cho backend kiểm tra chữ ký. */
export async function verifyVnpayReturn(search: string): Promise<VnpayReturnResult> {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const res = await fetch(`${API_URL}/payments/vnpay/return?${query}`, {
    cache: 'no-store',
  });
  return parseResponse(res, 'Không thể kiểm tra kết quả thanh toán');
}
