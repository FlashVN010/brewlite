'use client';

import { ProductGrid } from '@/components/ProductGrid';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AUTH_TOKEN_KEY } from '@/lib/api';
import { useCartStore } from '@/store/cartStore';

export default function MenuPage() {
  const totalItems = useCartStore((s) => s.totalItems()); // lấy số luôn
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setIsLoggedIn(Boolean(window.sessionStorage.getItem(AUTH_TOKEN_KEY)));
      setReady(true);
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-10 bg-white border-b px-4 py-3 flex items-center justify-between">
        <h1 className="text-xl font-bold text-amber-800">BrewLite</h1>

        <nav aria-label="Tài khoản và giỏ hàng" className="flex items-center gap-2 sm:gap-3">
          <Link href="/cart" className="relative p-2" aria-label="Giỏ hàng">
            <span className="text-2xl">🛒</span>
            {ready && totalItems > 0 && (
              <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                {totalItems}
              </span>
            )}
          </Link>
          <Link
            href={isLoggedIn ? '/orders' : '/login?next=/'}
            className="rounded-full border border-amber-200 px-3 py-2 text-sm font-medium text-amber-800 transition hover:bg-amber-50"
          >
            {isLoggedIn ? 'Lịch sử' : 'Đăng nhập'}
          </Link>
        </nav>
      </header>

      <main className="container mx-auto px-4 py-6">
        <section
          aria-labelledby="banner-heading"
          className="mb-10 overflow-hidden rounded-3xl bg-linear-to-br from-amber-950 via-amber-900 to-amber-800 text-white shadow-lg md:grid md:grid-cols-2"
        >
          <div className="flex flex-col items-start justify-center px-6 py-10 sm:px-10 md:py-14">
            <p className="mb-4 text-sm font-semibold tracking-widest text-amber-200">
              PHA CHẾ TẠI CHỖ · THƯỞNG THỨC MỖI NGÀY
            </p>
            <h2 id="banner-heading" className="max-w-lg text-3xl font-bold leading-tight sm:text-4xl lg:text-5xl">
              Khởi đầu ngày mới cùng BrewLite
            </h2>
            <p className="mt-5 max-w-md text-base leading-relaxed text-amber-100 sm:text-lg">
              Cà phê đậm vị, trà thơm mát. Chọn thức uống yêu thích, tùy chỉnh
              size và topping theo cách của bạn.
            </p>
            <a
              href="#menu"
              className="mt-7 inline-flex items-center rounded-full bg-amber-400 px-6 py-3 font-semibold text-amber-950 transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-300"
            >
              Khám phá menu
              <span aria-hidden="true" className="ml-2">↓</span>
            </a>
          </div>
          <div className="relative min-h-64 md:min-h-96">
            <Image
              src="/images/banner.jpg"
              alt="Cà phê thơm ngon tại BrewLite"
              fill
              loading="eager"
              sizes="(max-width: 768px) 100vw, 50vw"
              className="object-cover"
            />
          </div>
        </section>

        <section id="menu" aria-labelledby="menu-heading" className="scroll-mt-24">
          <h2 id="menu-heading" className="mb-2 text-2xl font-bold text-amber-950">
            Menu đồ uống
          </h2>
          <p className="mb-6 text-gray-600">Chọn một món ngon cho ngày của bạn.</p>
          <ProductGrid />
        </section>
      </main>
    </div>
  );
}