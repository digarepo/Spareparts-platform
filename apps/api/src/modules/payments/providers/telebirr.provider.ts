import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomInt,
  sign as cryptoSign,
  verify as cryptoVerify,
  constants as cryptoConstants,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
import { Agent } from 'undici';
import { decimalStringToMinorUnits } from '@spareparts/contracts/payments';
import type {
  PaymentProviderCapabilities,
  PaymentProviderInitiationInput,
  PaymentProviderInitiationResult,
  PaymentProviderPort,
  PaymentProviderSessionInitiationInput,
  PaymentProviderSessionInitiationResult,
  PaymentProviderVerificationResult,
} from '@spareparts/domains/payments';
import { TELEBIRR_CA_CERTIFICATES } from './telebirr-ca';

type JsonObject = Record<string, unknown>;

const TEST_API_BASE_URL =
  'https://developerportal.ethiotelebirr.et:38443/apiaccess/payment/gateway';
const TEST_WEB_BASE_URL = 'https://developerportal.ethiotelebirr.et:38443/payment/web/paygate';
const PRODUCTION_API_BASE_URL =
  'https://superapp.ethiomobilemoney.et:38443/apiaccess/payment/gateway';
const PRODUCTION_WEB_BASE_URL = 'https://superapp.ethiomobilemoney.et:38443/payment/web/paygate';

const SUCCESS_STATUSES = new Set(['COMPLETED', 'PAY_SUCCESS', 'SUCCESS', 'PAID']);
const FAILURE_STATUSES = new Set(['PAY_FAILED', 'FAILED']);
const CANCELLATION_STATUSES = new Set(['PAY_CANCEL', 'CANCEL', 'CANCELLED']);

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function numericText(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return text(value);
}

function stringifyValue(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return typeof value === 'string' ? value : undefined;
}

function normalizePem(secret: string, privateKey: boolean): string {
  const trimmed = secret.trim();
  if (trimmed.includes('-----BEGIN')) return trimmed.replace(/\\n/g, '\n');
  const body = trimmed.replace(/\\n/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return secret;
  const wrapped = body.match(/.{1,64}/g)?.join('\n') ?? body;
  const labels = privateKey
    ? (['PRIVATE KEY', 'RSA PRIVATE KEY'] as const)
    : (['PUBLIC KEY', 'RSA PUBLIC KEY'] as const);
  const candidates = labels.map(
    (label) => `-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----\n`,
  );
  for (const candidate of candidates) {
    try {
      if (privateKey) createPrivateKey(candidate);
      else createPublicKey(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  return candidates[0] ?? secret;
}

function flattenSigningFields(input: JsonObject): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  const omitted = new Set([
    'sign',
    'sign_type',
    'header',
    'refund_info',
    'openType',
    'raw_request',
    'biz_content',
  ]);
  const push = (key: string, value: unknown): void => {
    if (isObject(value)) {
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        const scalar = stringifyValue(nestedValue);
        if (scalar !== undefined) fields.push([nestedKey, scalar]);
      }
      return;
    }
    const scalar = stringifyValue(value);
    if (scalar !== undefined) fields.push([key, scalar]);
  };

  for (const [key, value] of Object.entries(input)) {
    if (omitted.has(key)) continue;
    push(key, value);
  }
  if (isObject(input.biz_content)) push('biz_content', input.biz_content);
  fields.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return fields;
}

function canonicalString(input: JsonObject): string {
  return flattenSigningFields(input)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

@Injectable()
export class TelebirrPaymentProvider implements PaymentProviderPort {
  readonly name = 'telebirr';
  readonly capabilities: PaymentProviderCapabilities = {
    hostedCheckout: true,
    paymentSessions: true,
    directPaymentIntents: true,
    serverSideVerification: true,
    webhookSignatureScheme: 'payload-rsa-pss',
    methods: ['mobile_money'],
    currencies: ['ETB'],
  };

  private cachedToken?: { token: string; expiresAtMs: number };
  private cachedPrivateKey?: string;
  private cachedPublicKey?: string;
  private dispatcherInstance?: Agent;

  assertConfiguration(): void {
    const environment = this.environment();
    if (!['test', 'production', 'live'].includes(environment)) {
      throw new Error('TELEBIRR_ENVIRONMENT must be test or production');
    }
    for (const name of [
      'TELEBIRR_FABRIC_APP_ID',
      'TELEBIRR_APP_SECRET',
      'TELEBIRR_MERCHANT_APP_ID',
      'TELEBIRR_MERCHANT_CODE',
      'TELEBIRR_NOTIFY_URL',
    ]) {
      if (!process.env[name]?.trim()) throw new Error(`${name} must be configured`);
    }
    if (!/^\d{6}$/.test(process.env.TELEBIRR_MERCHANT_CODE!.trim())) {
      throw new Error('TELEBIRR_MERCHANT_CODE must be a six digit merchant short code');
    }
    for (const [name, value] of [
      ['TELEBIRR_NOTIFY_URL', process.env.TELEBIRR_NOTIFY_URL],
      ['TELEBIRR_API_BASE_URL', process.env.TELEBIRR_API_BASE_URL],
      ['TELEBIRR_WEB_BASE_URL', process.env.TELEBIRR_WEB_BASE_URL],
    ] as const) {
      if (!value) continue;
      const url = new URL(value);
      if (url.protocol !== 'https:') throw new Error(`${name} must use HTTPS`);
      if (name === 'TELEBIRR_NOTIFY_URL') {
        const host = url.hostname.toLowerCase();
        const privateIpv4 =
          /^127\./.test(host) ||
          /^10\./.test(host) ||
          /^192\.168\./.test(host) ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(host);
        if (
          host === 'localhost' ||
          host === '::1' ||
          host.endsWith('.local') ||
          host.endsWith('.internal') ||
          privateIpv4
        ) {
          throw new Error('TELEBIRR_NOTIFY_URL must be publicly reachable by Telebirr');
        }
      }
    }
    try {
      createPrivateKey(this.privateKey());
      createPublicKey(this.publicKey());
    } catch {
      throw new Error('Telebirr RSA keys could not be parsed');
    }
  }

  async createPaymentIntent(
    input: PaymentProviderInitiationInput,
  ): Promise<PaymentProviderInitiationResult> {
    this.assertConfiguration();
    this.assertSupportedPayment(input.method, input.amount.currency);
    const merchantOrderId = `P${input.paymentId}A${input.paymentAttemptId}`;
    const checkout = await this.createCheckout(
      input.amount.amountMinor,
      merchantOrderId,
      input.returnUrl,
    );
    return {
      providerIntentId: merchantOrderId,
      providerPaymentId: undefined,
      clientAction: checkout.clientAction,
      providerPayload: {
        merchantOrderId,
        merchantReference: merchantOrderId,
        prepayId: checkout.prepayId,
        mode: this.isProduction() ? 'production' : 'test',
      },
    };
  }

  async createPaymentSession(
    input: PaymentProviderSessionInitiationInput,
  ): Promise<PaymentProviderSessionInitiationResult> {
    this.assertConfiguration();
    this.assertSupportedPayment(input.method, input.totalAmount.currency);
    const merchantOrderId = `S${input.paymentSessionId}`;
    const checkout = await this.createCheckout(
      input.totalAmount.amountMinor,
      merchantOrderId,
      input.returnUrl,
    );
    return {
      providerSessionReference: merchantOrderId,
      clientAction: checkout.clientAction,
      providerPayload: {
        merchantOrderId,
        merchantReference: merchantOrderId,
        prepayId: checkout.prepayId,
        mode: this.isProduction() ? 'production' : 'test',
      },
    };
  }

  verifyWebhookSignature(
    payload: unknown,
    _signature: string | undefined,
    _rawBody?: Uint8Array,
  ): boolean {
    const flat = this.extractNotification(payload);
    if (!flat) return false;
    const signature = text(flat.sign);
    const signType = text(flat.sign_type);
    if (!signature || !signType || !/SHA256WithRSA/i.test(signType)) return false;
    const variants: JsonObject[] = [flat];
    if (text(flat.transId) && !text(flat.trans_id)) {
      const aliased = { ...flat, trans_id: flat.transId };
      delete (aliased as JsonObject).transId;
      variants.push(aliased);
    }
    for (const candidate of variants) {
      const message = canonicalString(candidate);
      for (const normalized of this.signatureCandidates(signature)) {
        try {
          if (
            cryptoVerify(
              'sha256',
              Buffer.from(message, 'utf8'),
              {
                key: this.publicKey(),
                padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
                saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
              },
              normalized,
            )
          ) {
            return true;
          }
        } catch {
          continue;
        }
      }
    }
    return false;
  }

  normalizeWebhook(payload: unknown): unknown {
    const flat = this.extractNotification(payload);
    const merchantOrderId = flat && text(flat.merch_order_id);
    const status = flat && (text(flat.trade_status) ?? text(flat.status));
    const amountText = flat && numericText(flat.total_amount);
    const currency = flat && (text(flat.trans_currency) ?? 'ETB');
    if (!flat || !merchantOrderId || !status || !amountText || !currency) {
      throw new Error('Telebirr notification is missing required payment fields');
    }
    if (text(flat.merch_code) && text(flat.merch_code) !== this.env('TELEBIRR_MERCHANT_CODE')) {
      throw new Error('Telebirr notification merchant code does not match configuration');
    }
    if (text(flat.appid) && text(flat.appid) !== this.env('TELEBIRR_MERCHANT_APP_ID')) {
      throw new Error('Telebirr notification merchant app id does not match configuration');
    }
    const amountMinor = decimalStringToMinorUnits(amountText, currency.toUpperCase());
    const internal = this.parseInternalIds(merchantOrderId);
    const canonical = canonicalString(flat);
    return {
      provider: this.name,
      providerEventId: `telebirr_${createHash('sha256').update(canonical).digest('hex')}`,
      eventType: this.mapEventType(status),
      occurredAt: this.notificationTime(flat),
      paymentSessionId: internal?.paymentSessionId,
      paymentId: internal?.paymentId,
      paymentAttemptId: internal?.paymentAttemptId,
      providerReference: merchantOrderId,
      payload: {
        ...flat,
        amount: amountMinor,
        amountMinor,
        currency: currency.toUpperCase(),
      },
    };
  }

  async verifyPayment(providerReference: string): Promise<PaymentProviderVerificationResult> {
    this.assertConfiguration();
    const token = await this.fabricToken();
    const requestObject = this.signRequestObject({
      nonce_str: this.nonce(),
      method: 'payment.queryorder',
      timestamp: this.timestamp(),
      version: '1.0',
      biz_content: {
        appid: this.env('TELEBIRR_MERCHANT_APP_ID'),
        merch_code: this.env('TELEBIRR_MERCHANT_CODE'),
        merch_order_id: providerReference,
      },
    });
    const response = await this.apiRequest('/payment/v1/merchant/queryOrder', requestObject, token);
    const business = isObject(response.biz_content) ? response.biz_content : response;
    const status =
      text(business.trade_status) ??
      text(business.tradeStatus) ??
      text(business.order_status) ??
      text(business.orderStatus) ??
      text(business.status);
    if (!status)
      throw new ServiceUnavailableException('Telebirr order query omitted payment status');
    const normalized = status.toUpperCase();
    const amountText =
      numericText(business.total_amount) ??
      numericText(business.totalAmount) ??
      text(business.trans_amount) ??
      text(business.amount);
    const currency = (
      text(business.trans_currency) ??
      text(business.transCurrency) ??
      text(business.currency) ??
      'ETB'
    ).toUpperCase();
    if (!amountText)
      throw new ServiceUnavailableException('Telebirr order query omitted payment amount');
    return {
      status: SUCCESS_STATUSES.has(normalized)
        ? 'success'
        : FAILURE_STATUSES.has(normalized) || CANCELLATION_STATUSES.has(normalized)
          ? 'failed'
          : 'pending',
      amount: { amountMinor: decimalStringToMinorUnits(amountText, currency), currency },
      currency,
      providerReference,
      merchantReference: providerReference,
      rawPayload: business,
    };
  }

  private assertSupportedPayment(method: string, currency: string): void {
    if (!(this.capabilities.methods as readonly string[]).includes(method)) {
      throw new Error(`Telebirr adapter does not support payment method: ${method}`);
    }
    if (!this.capabilities.currencies.includes(currency)) {
      throw new Error(`Telebirr adapter does not support currency: ${currency}`);
    }
  }

  private async createCheckout(
    amountMinor: number,
    merchantOrderId: string,
    returnUrl?: string,
  ): Promise<{
    prepayId: string;
    clientAction: { type: 'redirect'; url: string; instructions: string };
    expiresAt: string;
  }> {
    if (!/^[A-Za-z0-9]+$/.test(merchantOrderId)) {
      throw new Error('Telebirr merchant order id must be alphanumeric');
    }
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new Error('Telebirr amount must be positive integer minor units');
    }
    const token = await this.fabricToken();
    const totalAmount = `${Math.floor(amountMinor / 100)}.${String(amountMinor % 100).padStart(2, '0')}`;
    const requestObject = this.signRequestObject({
      nonce_str: this.nonce(),
      method: 'payment.preorder',
      timestamp: this.timestamp(),
      version: '1.0',
      biz_content: {
        notify_url: this.env('TELEBIRR_NOTIFY_URL'),
        appid: this.env('TELEBIRR_MERCHANT_APP_ID'),
        merch_code: this.env('TELEBIRR_MERCHANT_CODE'),
        merch_order_id: merchantOrderId,
        trade_type: 'Checkout',
        title: 'Spare Parts Order',
        total_amount: totalAmount,
        trans_currency: 'ETB',
        timeout_express: '120m',
        payee_identifier: this.env('TELEBIRR_MERCHANT_CODE'),
        payee_identifier_type: '04',
        payee_type: '5000',
        redirect_url: returnUrl,
      },
    });
    const response = await this.apiRequest('/payment/v1/merchant/preOrder', requestObject, token);
    const business = isObject(response.biz_content) ? response.biz_content : response;
    const prepayId = text(business.prepay_id);
    if (!prepayId)
      throw new ServiceUnavailableException('Telebirr preorder response omitted prepay_id');
    const checkoutUrl = this.checkoutUrl(prepayId);
    const expiresAt = new Date(Date.now() + 120 * 60_000).toISOString();
    return {
      prepayId,
      expiresAt,
      clientAction: {
        type: 'redirect',
        url: checkoutUrl,
        instructions: 'Complete the payment in the Telebirr hosted checkout before it expires.',
      },
    };
  }

  private checkoutUrl(prepayId: string): string {
    const signable = {
      appid: this.env('TELEBIRR_MERCHANT_APP_ID'),
      merch_code: this.env('TELEBIRR_MERCHANT_CODE'),
      nonce_str: this.nonce(),
      prepay_id: prepayId,
      timestamp: this.timestamp(),
    };
    const signature = this.signCanonical(canonicalString(signable));
    const query = new URLSearchParams({
      ...signable,
      sign: signature,
      sign_type: 'SHA256WithRSA',
      version: '1.0',
      trade_type: 'Checkout',
    });
    return `${this.webBaseUrl()}?${query.toString()}`;
  }

  private async fabricToken(): Promise<string> {
    if (this.cachedToken && this.cachedToken.expiresAtMs > Date.now() + 30_000)
      return this.cachedToken.token;
    const response = await this.apiRequest('/payment/v1/token', {
      appSecret: this.env('TELEBIRR_APP_SECRET'),
    });
    const token = text(response.token) ?? text(response.fabricToken);
    if (!token)
      throw new ServiceUnavailableException('Telebirr token response omitted fabric token');
    const expiration =
      numericText(response.expirationDate) ?? numericText(response.expiration_date);
    const numericExpiration = expiration && /^\d+$/.test(expiration) ? Number(expiration) : NaN;
    const parsedDateExpiration = expiration ? Date.parse(expiration) : NaN;
    const expiresAtMs = Number.isFinite(numericExpiration)
      ? numericExpiration < 1e12
        ? numericExpiration * 1000
        : numericExpiration
      : Number.isFinite(parsedDateExpiration)
        ? parsedDateExpiration
        : Date.now() + 5 * 60_000;
    this.cachedToken = { token, expiresAtMs };
    return token;
  }

  private async apiRequest(
    path: string,
    body: JsonObject,
    fabricToken?: string,
  ): Promise<JsonObject> {
    const timeoutMs = Number(process.env.TELEBIRR_HTTP_TIMEOUT_MS ?? 15000);
    const response = await fetch(`${this.apiBaseUrl()}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-APP-Key': this.env('TELEBIRR_FABRIC_APP_ID'),
        ...(fabricToken ? { Authorization: fabricToken } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      dispatcher: this.dispatcher(timeoutMs),
    } as RequestInit & { dispatcher: Agent });
    const textBody = await response.text();
    let parsed: unknown;
    try {
      parsed = textBody ? JSON.parse(textBody) : {};
    } catch {
      throw new ServiceUnavailableException('Telebirr returned a non-JSON response');
    }
    if (!response.ok)
      throw new ServiceUnavailableException(`Telebirr API returned HTTP ${response.status}`);
    if (!isObject(parsed))
      throw new ServiceUnavailableException('Telebirr returned an invalid response');
    const providerErrorCode = text(parsed.errorCode);
    if (providerErrorCode) {
      const providerMessage = text(parsed.errorMsg);
      throw new ServiceUnavailableException(
        `Telebirr API rejected the request with code ${providerErrorCode}${providerMessage ? `: ${providerMessage}` : ''}`,
      );
    }
    const code =
      parsed.code === undefined || parsed.code === null ? undefined : String(parsed.code);
    if (code !== undefined && !['0', '00000'].includes(code)) {
      throw new ServiceUnavailableException(`Telebirr API rejected the request with code ${code}`);
    }
    return parsed;
  }

  private dispatcher(timeoutMs: number): Agent {
    if (!this.dispatcherInstance) {
      const extraCa = process.env.TELEBIRR_CA_CERT_PATH?.trim()
        ? [readFileSync(process.env.TELEBIRR_CA_CERT_PATH.trim(), 'utf8')]
        : [];
      this.dispatcherInstance = new Agent({
        connectTimeout: timeoutMs,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        connect: { ca: [...rootCertificates, ...TELEBIRR_CA_CERTIFICATES, ...extraCa] },
      });
    }
    return this.dispatcherInstance;
  }

  private signRequestObject(input: JsonObject): JsonObject {
    const signable = { ...input };
    delete signable.sign;
    const signature = this.signCanonical(canonicalString(signable));
    return { ...input, sign: signature, sign_type: 'SHA256WithRSA' };
  }

  private signCanonical(message: string): string {
    return cryptoSign('sha256', Buffer.from(message, 'utf8'), {
      key: this.privateKey(),
      padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
      saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
    }).toString('base64');
  }

  private signatureCandidates(signature: string): Buffer[] {
    let urlDecoded = signature;
    try {
      urlDecoded = decodeURIComponent(signature);
    } catch {
      // Keep the original signature when it was not URL-encoded.
    }
    const candidates = [
      signature.replaceAll(' ', '+'),
      signature,
      urlDecoded.replaceAll(' ', '+'),
      urlDecoded,
    ];
    const decoded = new Map<string, Buffer>();
    for (const candidate of candidates) {
      const padded = candidate + '='.repeat((4 - (candidate.length % 4)) % 4);
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(padded)) continue;
      const buffer = Buffer.from(padded, 'base64');
      if (buffer.length > 0) decoded.set(buffer.toString('hex'), buffer);
    }
    return [...decoded.values()];
  }

  private extractNotification(payload: unknown): JsonObject | undefined {
    if (!isObject(payload)) return undefined;
    if (isObject(payload.data) && text(payload.data.merch_order_id)) return payload.data;
    return text(payload.merch_order_id) ? payload : undefined;
  }

  private parseInternalIds(
    merchantOrderId: string,
  ): { paymentSessionId?: string; paymentId?: string; paymentAttemptId?: string } | undefined {
    const session = /^S([0-9A-HJKMNP-TV-Z]{26})$/.exec(merchantOrderId);
    if (session) return { paymentSessionId: session[1] };
    const direct = /^P([0-9A-HJKMNP-TV-Z]{26})A([0-9A-HJKMNP-TV-Z]{26})$/.exec(merchantOrderId);
    if (direct) return { paymentId: direct[1], paymentAttemptId: direct[2] };
    return undefined;
  }

  private mapEventType(status: string): string {
    const normalized = status.toUpperCase();
    if (SUCCESS_STATUSES.has(normalized)) return 'payment.succeeded';
    if (FAILURE_STATUSES.has(normalized)) return 'payment.failed';
    if (CANCELLATION_STATUSES.has(normalized)) return 'payment.cancelled';
    return `telebirr.${normalized.toLowerCase()}`;
  }

  private notificationTime(flat: JsonObject): string {
    for (const key of ['notify_time', 'trans_end_time']) {
      const value = text(flat[key]);
      if (value && /^\d{10,13}$/.test(value)) {
        return new Date(Number(value.length === 10 ? `${value}000` : value)).toISOString();
      }
    }
    return new Date().toISOString();
  }

  private env(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) throw new ServiceUnavailableException(`${name} is not configured`);
    return value;
  }

  private privateKey(): string {
    if (!this.cachedPrivateKey) {
      const inline = process.env.TELEBIRR_PRIVATE_KEY?.trim();
      const path = process.env.TELEBIRR_PRIVATE_KEY_PATH?.trim();
      if (!inline && !path)
        throw new ServiceUnavailableException('Telebirr private key is not configured');
      this.cachedPrivateKey = normalizePem(inline ?? readFileSync(path!, 'utf8'), true);
    }
    return this.cachedPrivateKey;
  }

  private publicKey(): string {
    if (!this.cachedPublicKey) {
      const inline = process.env.TELEBIRR_PUBLIC_KEY?.trim();
      const path = process.env.TELEBIRR_PUBLIC_KEY_PATH?.trim();
      this.cachedPublicKey =
        inline || path
          ? normalizePem(inline ?? readFileSync(path!, 'utf8'), false)
          : createPublicKey(this.privateKey()).export({ type: 'spki', format: 'pem' }).toString();
    }
    return this.cachedPublicKey;
  }

  private environment(): string {
    return process.env.TELEBIRR_ENVIRONMENT?.trim().toLowerCase() ?? 'test';
  }

  private isProduction(): boolean {
    return ['production', 'live'].includes(this.environment());
  }

  private apiBaseUrl(): string {
    return (
      process.env.TELEBIRR_API_BASE_URL?.trim() ??
      (this.isProduction() ? PRODUCTION_API_BASE_URL : TEST_API_BASE_URL)
    ).replace(/\/+$/, '');
  }

  private webBaseUrl(): string {
    return (
      process.env.TELEBIRR_WEB_BASE_URL?.trim() ??
      (this.isProduction() ? PRODUCTION_WEB_BASE_URL : TEST_WEB_BASE_URL)
    ).replace(/[?&]+$/, '');
  }

  private nonce(): string {
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let value = '';
    for (let index = 0; index < 32; index += 1) {
      value += alphabet[randomInt(0, alphabet.length)];
    }
    return value;
  }

  private timestamp(): string {
    return Math.floor(Date.now() / 1000).toString();
  }
}
