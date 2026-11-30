import { BadGatewayException, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';

export type VnpParams = Record<string, string>;

export interface BuildPaymentUrlInput {
  txnRef: string;
  amount: number; // VND, chưa nhân 100
  orderInfo: string;
  ipAddr: string;
  bankCode?: string;
  locale?: 'vn' | 'en';
  expireMinutes?: number;
  now?: Date;
}

const VNP_VERSION = '2.1.0';
const GMT7_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Ký và kiểm tra chữ ký giao dịch VNPAY (HMAC-SHA512).
 * Cách mã hoá giống code demo NodeJS của VNPAY:
 * sắp xếp key tăng dần, encodeURIComponent value, đổi %20 thành +.
 */
@Injectable()
export class VnpayService {
  private readonly logger = new Logger(VnpayService.name);

  constructor(private readonly config: ConfigService) {}

  private get tmnCode(): string {
    return this.required('VNPAY_TMN_CODE');
  }

  private get hashSecret(): string {
    return this.required('VNPAY_HASH_SECRET');
  }

  private get payUrl(): string {
    return (
      this.config.get<string>('VNPAY_URL') ??
      'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'
    );
  }

  private get returnUrl(): string {
    return this.required('VNPAY_RETURN_URL');
  }

  buildPaymentUrl(input: BuildPaymentUrlInput): string {
    const now = input.now ?? new Date();
    const expire = new Date(
      now.getTime() + (input.expireMinutes ?? 15) * 60 * 1000,
    );

    const params: VnpParams = {
      vnp_Version: VNP_VERSION,
      vnp_Command: 'pay',
      vnp_TmnCode: this.tmnCode,
      vnp_Amount: String(Math.round(input.amount * 100)),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: input.txnRef,
      vnp_OrderInfo: input.orderInfo,
      vnp_OrderType: 'other',
      vnp_Locale: input.locale ?? 'vn',
      vnp_ReturnUrl: this.returnUrl,
      vnp_IpAddr: input.ipAddr,
      vnp_CreateDate: VnpayService.formatDate(now),
      vnp_ExpireDate: VnpayService.formatDate(expire),
    };
    if (input.bankCode) {
      params.vnp_BankCode = input.bankCode;
    }

    const signData = VnpayService.buildSignData(params);
    const secureHash = this.sign(signData);
    return `${this.payUrl}?${signData}&vnp_SecureHash=${secureHash}`;
  }

  async queryTransaction(txnRef: string, transactionDate: string, ipAddr: string): Promise<VnpParams> {
    const params: VnpParams = {
      vnp_RequestId: randomUUID().replace(/-/g, ''),
      vnp_Version: VNP_VERSION,
      vnp_Command: 'querydr',
      vnp_TmnCode: this.tmnCode,
      vnp_TxnRef: txnRef,
      vnp_TransactionDate: transactionDate,
      vnp_CreateDate: VnpayService.formatDate(new Date()),
      vnp_IpAddr: ipAddr,
      vnp_OrderInfo: `Kiem tra giao dich ${txnRef}`,
    };
    params.vnp_SecureHash = this.sign(Object.values(params).join('|'));
    const apiUrl = this.config.get<string>('VNPAY_API_URL') ??
      new URL('/merchant_webapi/api/transaction', this.payUrl).href;
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(10000),
      });
      body = await response.json();
    } catch (error) {
      this.logger.error('Không kết nối được API đối soát VNPAY', error instanceof Error ? error.message : String(error));
      throw new BadGatewayException('Không kiểm tra được VNPAY. Đơn vẫn được giữ nguyên, vui lòng thử lại sau.');
    }
    if (!response.ok || !body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadGatewayException('Phản hồi đối soát VNPAY không hợp lệ. Đơn vẫn được giữ nguyên.');
    }
    const result: VnpParams = {};
    for (const [key, value] of Object.entries(body)) {
      if (key.startsWith('vnp_') && typeof value === 'string') result[key] = value;
    }
    const fields = [
      'vnp_ResponseId', 'vnp_Command', 'vnp_ResponseCode', 'vnp_Message',
      'vnp_TmnCode', 'vnp_TxnRef', 'vnp_Amount', 'vnp_BankCode', 'vnp_PayDate',
      'vnp_TransactionNo', 'vnp_TransactionType', 'vnp_TransactionStatus',
      'vnp_OrderInfo', 'vnp_PromotionCode', 'vnp_PromotionAmount',
    ];
    const expected = Buffer.from(this.sign(fields.map((key) => result[key] ?? '').join('|')).toLowerCase());
    const received = Buffer.from((result.vnp_SecureHash ?? '').toLowerCase());
    if (expected.length !== received.length || !timingSafeEqual(expected, received) ||
        result.vnp_Command !== 'querydr' || result.vnp_TmnCode !== params.vnp_TmnCode ||
        result.vnp_TxnRef !== txnRef) {
      throw new BadGatewayException('Không xác thực được kết quả đối soát VNPAY. Đơn vẫn được giữ nguyên.');
    }
    if (result.vnp_ResponseCode !== '00') {
      const message = result.vnp_ResponseCode === '91'
        ? 'VNPAY chưa tìm thấy giao dịch; chưa thể xác nhận chưa trừ tiền.'
        : result.vnp_ResponseCode === '94'
          ? 'VNPAY giới hạn truy vấn trong 5 phút. Vui lòng thử lại sau.'
          : 'VNPAY chưa trả được kết quả giao dịch. Vui lòng thử lại sau.';
      throw new BadGatewayException(message);
    }
    if (result.vnp_TransactionType !== '01' || !/^\d+$/.test(result.vnp_Amount ?? '') ||
        !/^\d{2}$/.test(result.vnp_TransactionStatus ?? '')) {
      throw new BadGatewayException('Dữ liệu giao dịch VNPAY không hợp lệ. Đơn vẫn được giữ nguyên.');
    }
    return result;
  }

  /** Kiểm tra checksum của dữ liệu VNPAY gửi về (IPN / Return URL). */
  verify(query: Record<string, unknown>): { valid: boolean; params: VnpParams } {
    const params: VnpParams = {};
    for (const [key, value] of Object.entries(query)) {
      if (key.startsWith('vnp_') && typeof value === 'string') {
        params[key] = value;
      }
    }

    const receivedHash = params.vnp_SecureHash ?? '';
    delete params.vnp_SecureHash;
    delete params.vnp_SecureHashType;

    const expected = this.sign(VnpayService.buildSignData(params));
    const a = Buffer.from(expected.toLowerCase());
    const b = Buffer.from(receivedHash.toLowerCase());
    const valid = a.length === b.length && timingSafeEqual(a, b);

    return { valid, params };
  }

  private sign(data: string): string {
    return createHmac('sha512', this.hashSecret)
      .update(Buffer.from(data, 'utf-8'))
      .digest('hex');
  }

  private required(name: string): string {
    const value = this.config.get<string>(name);
    if (!value) {
      throw new InternalServerErrorException(
        `Thiếu cấu hình ${name} cho VNPAY`,
      );
    }
    return value;
  }

  static buildSignData(params: VnpParams): string {
    return Object.keys(params)
      .sort()
      .map(
        (key) =>
          `${key}=${encodeURIComponent(params[key]).replace(/%20/g, '+')}`,
      )
      .join('&');
  }

  /** yyyyMMddHHmmss theo giờ GMT+7, không phụ thuộc timezone của server. */
  static formatDate(date: Date): string {
    const d = new Date(date.getTime() + GMT7_OFFSET_MS);
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
      `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
      `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
    );
  }
}
