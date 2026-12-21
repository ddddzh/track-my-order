import { describe, expect, it } from 'vitest';
import {
  cleanPlaceholder,
  detectCarrier,
  normalizeTrackingUrl,
  resolveTracking,
  sanitizeTrackingUrlCell,
} from '../carrier';

describe('carrier offline recognition & URL resolution', () => {
  it('cleans manual template placeholders like "?"', () => {
    expect(cleanPlaceholder('?')).toBe('');
    expect(cleanPlaceholder('  ')).toBe('');
    expect(cleanPlaceholder('N/A')).toBe('');
    expect(cleanPlaceholder('9434636208310291051726')).toBe('9434636208310291051726');
  });

  it('normalizes bare FedEx URL from Example 3 by prepending https://', () => {
    expect(
      normalizeTrackingUrl('fedex.com/fedextrack/wtrk/track?trknbr=385016327906'),
    ).toBe('https://fedex.com/fedextrack/wtrk/track?trknbr=385016327906');
  });

  it('auto-detects USPS & synthesizes official URL for Example 2 return tracking with "?" link', () => {
    const resolved = resolveTracking({
      trackingNumber: '9202394653041557740945',
      trackingUrl: '?',
    });
    expect(resolved.carrier).toBe('USPS');
    expect(resolved.urlSource).toBe('synthesized');
    expect(resolved.url).toBe(
      'https://tools.usps.com/go/TrackConfirmAction?tLabels=9202394653041557740945',
    );
  });

  it('preserves custom DHL Global Mail URL from Example 1 Shipment 1', () => {
    const customUrl =
      'https://webtrack.dhlglobalmail.com/orders/33872611284771043/details/420940859261290316837839241121';
    const resolved = resolveTracking({
      trackingNumber: '420940859261290316837839241121',
      trackingUrl: customUrl,
    });
    expect(resolved.carrier).toBe('DHL');
    expect(resolved.urlSource).toBe('custom');
    expect(resolved.url).toBe(customUrl);
  });

  it('detects UPS 1Z and FedEx 12-digit tracking numbers offline', () => {
    expect(detectCarrier('1Z999AA10123456784')).toBe('UPS');
    expect(detectCarrier('383162322307')).toBe('FedEx');
  });

  it('rejects javascript:, data:, and non-http(s) tracking URLs and matches carrier URLs strictly on hostname boundaries', () => {
    expect(normalizeTrackingUrl('javascript:alert(document.domain)')).toBe('');
    expect(normalizeTrackingUrl('JAVASCRIPT://ups.com/%0aalert(1)')).toBe('');
    expect(normalizeTrackingUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeTrackingUrlCell('javascript:fetch("https://evil.tld")')).toBe('');
    expect(sanitizeTrackingUrlCell('data:text/html,xss')).toBe('');
    expect(sanitizeTrackingUrlCell('fedex.com/fedextrack/?trknbr=123')).toBe(
      'fedex.com/fedextrack/?trknbr=123',
    );

    const malicious = resolveTracking({
      carrier: 'UPS',
      trackingNumber: '',
      trackingUrl: 'javascript:alert(1)',
    });
    expect(malicious.url).toBeNull();
    expect(malicious.urlSource).toBe('none');

    // Unrelated domains containing carrier substrings or query params must NOT match
    expect(detectCarrier('', 'https://startups.com/promo?number=12345')).toBe('');
    expect(detectCarrier('', 'https://cups.com/orders/99')).toBe('');
    expect(detectCarrier('', 'https://shop.example.com/callback?ref=ups.com')).toBe('');
    expect(detectCarrier('', 'https://www.ups.com/track?tracknum=1Z999AA10123456784')).toBe('UPS');
  });
});
