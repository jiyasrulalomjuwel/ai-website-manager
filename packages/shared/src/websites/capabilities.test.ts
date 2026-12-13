import { describe, expect, it } from 'vitest';
import { capabilitiesFor, normalizeDomain } from './capabilities';

describe('normalizeDomain', () => {
  it.each([
    ['example.com', 'example.com'],
    ['https://example.com/path?q=1', 'example.com'],
    ['HTTP://Example.COM:8080', 'example.com'],
    ['example.com.', 'example.com'],
    ['  sub.example.com  ', 'sub.example.com'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it('rejects empty input', () => {
    expect(() => normalizeDomain('   ')).toThrowError(/required/i);
  });

  it.each(['javascript:alert(1)', 'example.com:abc', 'http://'])(
    'rejects malformed input %s with a clear error',
    (input) => {
      expect(() => normalizeDomain(input)).toThrowError('Invalid domain');
    },
  );
});

describe('capabilitiesFor', () => {
  it('marks the product library only for product-oriented websites', () => {
    expect(capabilitiesFor('PRODUCT_PRICE_LIBRARY').supportsProductLibrary).toBe(true);
    expect(capabilitiesFor('ECOMMERCE').supportsProductLibrary).toBe(true);
    expect(capabilitiesFor('BLOG_NEWS').supportsProductLibrary).toBe(false);
  });

  it('marks the WordPress API only for WordPress', () => {
    expect(capabilitiesFor('WORDPRESS').supportsWordPressApi).toBe(true);
    expect(capabilitiesFor('STATIC').supportsWordPressApi).toBe(false);
  });
});
