import type { MetaDescriptor } from 'react-router';

/**
 * SEO metadata construction for public storefront routes (STOREUI12-001).
 *
 * @remarks
 * Canonical and OpenGraph URLs must be absolute. `VITE_STOREFRONT_PUBLIC_URL`
 * is the deployment authority when present; the incoming request origin is only
 * the local-development fallback. Query parameters are never copied implicitly:
 * each route chooses the bounded parameters that form its canonical state.
 */

const DEFAULT_ORIGIN = 'http://localhost:3001';
const STOREFRONT_BRAND_NAME = 'LeMekina';

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function validHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the public storefront origin for canonical metadata.
 *
 * @param requestUrl - Incoming request URL available to SSR loaders.
 * @param configuredUrl - Optional deployment public URL, primarily injectable for tests.
 * @returns An absolute HTTP or HTTPS origin without a trailing slash.
 */
export function resolveStorefrontPublicOrigin(requestUrl?: string, configuredUrl?: string): string {
  const configured = validHttpUrl((configuredUrl ?? '').trim());
  if (configured) return stripTrailingSlash(configured.origin);

  const runtimeConfigured = validHttpUrl(
    ((import.meta.env?.VITE_STOREFRONT_PUBLIC_URL as string | undefined) ?? '').trim(),
  );
  if (runtimeConfigured) return stripTrailingSlash(runtimeConfigured.origin);

  const request = validHttpUrl(requestUrl ?? '');
  if (request) return stripTrailingSlash(request.origin);

  return DEFAULT_ORIGIN;
}

/**
 * Builds an absolute canonical URL from an intentional canonical path.
 *
 * @param path - Route-owned canonical path plus any bounded query parameters.
 * @param requestUrl - Incoming request URL used as the development origin fallback.
 * @returns The absolute canonical URL.
 */
export function canonicalStorefrontUrl(path: string, requestUrl?: string): string {
  const origin = resolveStorefrontPublicOrigin(requestUrl);
  return new URL(path, origin).toString();
}

/**
 * Normalizes a metadata description without fabricating missing copy.
 *
 * @param value - Candidate description text.
 * @param maxLength - Bounded metadata length, defaulting to a conservative 300 chars.
 * @returns Whitespace-normalized text bounded to `maxLength`.
 */
export function normalizeSeoDescription(value: string, maxLength = 300): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  const truncated = normalized.slice(0, maxLength - 3).trimEnd();
  return `${truncated.replace(/[\s,.;:]+$/, '')}...`;
}

interface StorefrontMetadataInput {
  /** Page-specific title without the storefront suffix. */
  title: string;
  /** Page-specific description without fabricated fallbacks. */
  description: string;
  /** Absolute canonical URL produced by the route loader or canonical helper. */
  canonicalUrl: string;
  /** OpenGraph type. */
  type?: 'website' | 'product';
  /** Whether the route should be excluded from indexing. */
  noIndex?: boolean;
}

/**
 * Produces the complete baseline metadata descriptor set for a public route.
 *
 * @param input - Route-owned metadata input.
 * @returns Title, description, canonical, robots, and OpenGraph descriptors.
 */
export function storefrontMetadata(input: StorefrontMetadataInput): MetaDescriptor[] {
  const description = normalizeSeoDescription(input.description);
  return [
    { title: `${input.title} | ${STOREFRONT_BRAND_NAME}` },
    { name: 'description', content: description },
    { tagName: 'link', rel: 'canonical', href: input.canonicalUrl },
    ...(input.noIndex ? [{ name: 'robots', content: 'noindex,follow' }] : []),
    { property: 'og:title', content: `${input.title} | ${STOREFRONT_BRAND_NAME}` },
    { property: 'og:description', content: description },
    { property: 'og:type', content: input.type ?? 'website' },
    { property: 'og:url', content: input.canonicalUrl },
    { property: 'og:site_name', content: STOREFRONT_BRAND_NAME },
    {
      property: 'og:image',
      content: new URL('/icons/icon-512.png', input.canonicalUrl).toString(),
    },
    { property: 'og:image:alt', content: 'LeMekina brand icon' },
    { name: 'twitter:card', content: 'summary' },
    {
      name: 'twitter:image',
      content: new URL('/icons/icon-512.png', input.canonicalUrl).toString(),
    },
  ];
}

/**
 * Produces conservative metadata for private or non-indexable utility routes.
 *
 * @param title - Page-specific title without the storefront suffix.
 * @param description - Accurate route description.
 * @returns Title, description, and noindex robots descriptors without a canonical or OG preview.
 */
export function privateStorefrontMetadata(title: string, description: string): MetaDescriptor[] {
  return [
    { title: `${title} | ${STOREFRONT_BRAND_NAME}` },
    { name: 'description', content: normalizeSeoDescription(description) },
    { name: 'robots', content: 'noindex,nofollow' },
  ];
}

/**
 * Serializes bounded canonical query state in a stable parameter order.
 *
 * @param entries - Ordered query entries; empty values are omitted.
 * @returns A query string including the leading `?`, or an empty string.
 */
export function canonicalQueryString(
  entries: ReadonlyArray<readonly [string, string | number | undefined]>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value === undefined || String(value).trim() === '') continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}
