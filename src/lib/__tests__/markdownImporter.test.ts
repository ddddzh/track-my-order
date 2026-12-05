import { describe, expect, it } from 'vitest';
import { exportOrderToMarkdown, parseMarkdownOrders } from '../markdownImporter';
import { createSeedDemoDatabase } from '../demoData';

const EXAMPLE_1_MARINE_LAYER = `
# Order
## Merchant
marine layer
## Order Number
S-3663501
## Date
2026-11-27
## Items
- Marcus Quarter Zip Sweater
  - Navy
    - Large

- Luxe Jersey Rugby Polo
  - Navy Graphic
    - Larger
    - Large
  - Hydro
    - Large
    - Larger

- Flex Terry Pant - Slim Straight
  - Light Grey
    - 34-32
- Saturday Twill Chino - Slim Straight
  - China Blue
    - L-34
    - M-34

- Air Crew Tee
  - Deep Sea Cool Stripe
    - Larger
- Signature Sea Change Crew Tee
  - Keepsake Lilac
    - Larger
  - Canton
    - Larger
  - Granada Sky
    - Larger
- Hemp Cotton Relaxed Graphic Tee
  - Mood Indigo
    - Larger
  - Soft Chambray
    - Larger
  - Whitecap
    - Larger
- Everyday Sport Tee
  - Vintage Indigo Heather
    - Larger
  - Charcoal Heather
    - Larger
- Re-Spun Sport Graphic Tee
  - High Rise
    - Larger

## Purchase
- Amount
  - 1,113.76
- Card
  - PPG Amex Platinum 1003

# Shipping

## Shipment 1
### Items
- Luxe Jersey Rugby Polo
  - Hydro
    - Larger
### Tracking
420940859261290316837839241121
https://webtrack.dhlglobalmail.com/orders/33872611284771043/details/420940859261290316837839241121
### Ship Date
2026-11-28
### Deliver Date
2026-12-0

## Shipment 2
### Items
- Luxe Jersey Rugby Polo
  - Hydro
    - Large
- Everyday Sport Tee
  - Vintage Indigo Heather
    - Larger
### Tracking
9434636208310291051726
https://tools.usps.com/tracking/9434636208310291051726
### Ship Date
2026-11-28
### Deliver Date
2026-12-0

## Shipment 3
### Items
- Marcus Quarter Zip Sweater
  - Navy
    - Large
- Luxe Jersey Rugby Polo
  - Navy Graphic
    - Larger
    - Large
- Flex Terry Pant - Slim Straight
  - Light Grey
    - 34-32
- Saturday Twill Chino - Slim Straight
  - China Blue
    - L-34
    - M-34
- Air Crew Tee
  - Deep Sea Cool Stripe
    - Larger
- Signature Sea Change Crew Tee
  - Keepsake Lilac
    - Larger
  - Canton
    - Larger
  - Granada Sky
    - Larger
- Hemp Cotton Relaxed Graphic Tee
  - Whitecap
    - Larger
- Re-Spun Sport Graphic Tee
  - High Rise
    - Larger
### Tracking
9434650105795041039054
https://tools.usps.com/tracking/9434650105795041039054
### Ship Date
2026-11-30
### Deliver Date
2026-12-0

## Shipment 4
### Items
- Hemp Cotton Relaxed Graphic Tee
  - Mood Indigo
    - Larger
### Tracking
9400136208310336250570
https://tools.usps.com/tracking/9400136208310336250570
### Ship Date
2026-11-30
### Deliver Date
2026-12-0

## Shipment 5
### Items
- Everyday Sport Tee
  - Charcoal Heather
    - Larger
### Tracking
9400136208310336181805
https://tools.usps.com/tracking/9400136208310336181805
### Ship Date
2026-11-30
### Deliver Date
2026-12-0

## Shipment 6
### Items
- Hemp Cotton Relaxed Graphic Tee
  - Soft Chambray
    - Larger
### Tracking
9400136208310336120491
https://tools.usps.com/tracking/9400136208310336120491
### Ship Date
2026-11-2
### Deliver Date
2026-12-0

# Return
## Return Tracking Number
?
## Return Tracking Link
?
## Ship Date
2026-1
## Delivery Date
2026-1
`;

const EXAMPLE_2_SOCCER_RETURN = `
# Order
## Merchant
soccer.com
## Order Number
0438256363
## Date
2026-08-07
## Items
- Adidas Predator 94 Reverse FG
  - 9.5
  - 10
## Purchase
- Amount
  - 375.32
- Card
  - Amex Platinum Charles Schwab

# Shipping
## Tracking Number
383162322307
## Tracking Link
https://www.fedex.com/wtrk/track/?tracknumbers=383162322307&locale=en_US
## Ship Date
2026-08-14
## Received Date
2026-08-21

# Return
## Return Tracking Number
9202394653041557740945
## Return Tracking Link
?
## Ship Date
2026-08-28
## Delivery Date
2026-0
`;

const EXAMPLE_3_SOCCER_SOKITO = `
# Order
## Merchant
soccer.com
## Order Number
zding233+soccer-a@gmail.com
## Date
2026-11-15
## Items
- Sokito Devista Pearl Elite FG/AG
  - 9.5
  - 10
  - 10.5
## Purchase
- Amount
  - 703.74
- Card
  - Amex Platinum CS 1002

# Shipping
## Tracking Number
385016327906
## Tracking Link
fedex.com/fedextrack/wtrk/track?trknbr=385016327906
## Ship Date
2026-11-17
## Received Date
2026-11-25

# Return
## Return Tracking Number
?
## Return Tracking Link
?
## Ship Date
2026-1
## Delivery Date
2026-1
`;

const EXAMPLE_4_NIKE = `
# Order
## Merchant
nike.com
## Order Number
C01630469625
## Date
2026-11-26
## Items
- Jordan Sport Men's Dri-FIT Long-Sleeve Base Layer Top
  - White HQ8683-100
    - L
  - Black HQ8683-010
    - L

- Nike Pro Men's Dri-FIT Tight Long-Sleeve Fitness Top
  - Black/White FB7919-010
    - L
  - White/Black FB7919-100
    - L

- Nike AeroSwift Men's Dri-FIT ADV Short-Sleeve Running Top
  - Sapphire/Black HJ3377-570
    - L
  - Fusion Red/Black HJ3377-606
    - L
  - Light Current Blue/Black HJ3377-418
    - L

- Nike Tech Men's Dri-FIT ADV Short-Sleeve Top
  - College Grey/Black IM5729-009
    - L Tall
    - XL
    - XL Tall

- Nike AeroSwift Women's Dri-FIT ADV Cropped Running Tank Top
  - Barely Green/Black FN2713-394
    - S
- Nike AeroSwift Women's Dri-FIT ADV Running Singlet
  - Barely Green/Black IF1252-394
    - S
- Nike AeroSwift Women's Dri-FIT ADV Mid-Rise 3" Brief-Lined Running Shorts
  - Barely Green/Black FN2328-394
    - S

- Nike AeroSwift "Keely Hodgkinson" Women's Dri-FIT ADV Tight Running Shorts
  - Thunder Blue/Black/White/Linen
    - S *2

## Purchase
- Amount
  - 629.11
- Card
  - PPG Platinum 1003

# Shipping
## Shipment 1
### Items
- Nike AeroSwift Women's Dri-FIT ADV Mid-Rise 3" Brief-Lined Running Shorts
  - Barely Green/Black FN2328-394
    - S
### Tracking
1Z25Y0500362747241
https://www.ups.com/track?track=yes&trackNums=1Z25Y0500362747241&loc=en_US&requester=ST/trackdetails
### Ship Date
2026-11-27
### Deliver Date
2026-12-03

## Shipment 2
### Items
- Jordan Sport Men's Dri-FIT Long-Sleeve Base Layer Top
  - White HQ8683-100
    - L
  - Black HQ8683-010
    - L

- Nike Pro Men's Dri-FIT Tight Long-Sleeve Fitness Top
  - Black/White FB7919-010
    - L
  - White/Black FB7919-100
    - L

- Nike AeroSwift Men's Dri-FIT ADV Short-Sleeve Running Top
  - Fusion Red/Black HJ3377-606
    - L

- Nike AeroSwift "Keely Hodgkinson" Women's Dri-FIT ADV Tight Running Shorts
  - Thunder Blue/Black/White/Linen
    - S *2
### Tracking
1ZYW72270317888686
https://www.ups.com/track?track=yes&trackNums=1ZYW72270317888686&loc=en_US&requester=ST/trackdetails
### Ship Date
2026-11-28
### Deliver Date
2026-12-0

## Shipment 3
### Items
- Nike AeroSwift Women's Dri-FIT ADV Cropped Running Tank Top
  - Barely Green/Black FN2713-394
    - S
- Nike AeroSwift Women's Dri-FIT ADV Running Singlet
  - Barely Green/Black IF1252-394
    - S

- Nike AeroSwift Men's Dri-FIT ADV Short-Sleeve Running Top
  - Sapphire/Black HJ3377-570
    - L
### Tracking
1Z174W8F0332153157
https://www.ups.com/track?track=yes&trackNums=1Z174W8F0332153157&loc=en_US
### Ship Date
2026-11-28
### Deliver Date
2026-12-0

## Shipment 4
### Items
- Nike AeroSwift Men's Dri-FIT ADV Short-Sleeve Running Top
  - Light Current Blue/Black HJ3377-418
    - L
### Tracking
1ZH4F3010312053693
https://www.ups.com/track?track=yes&trackNums=1ZH4F3010312053693
### Ship Date
2026-11-2
### Deliver Date
2026-12-0

# Return

Return window is 60 days after delivery

- order date
  - 2026-1
  - N-10 days: 2026-1
  - N days: 2026-1
`;

describe('markdownImporter against all 4 real user examples', () => {
  it('parses Example 1 (marine layer) with 18 items matched across all 6 shipments and cleans partial dates', () => {
    const orders = parseMarkdownOrders(EXAMPLE_1_MARINE_LAYER);
    expect(orders).toHaveLength(1);
    const o = orders[0];

    expect(o.merchant).toBe('marine layer');
    expect(o.order_number).toBe('S-3663501');
    expect(o.order_date).toBe('2026-11-27');
    expect(o.total_amount).toBe(1113.76);
    expect(o.card).toBe('PPG Amex Platinum 1003');
    expect(o.items).toHaveLength(18);
    expect(o.shipments).toHaveLength(6);
    expect(o.returns).toHaveLength(0);

    // Every single one of the 18 items matched cleanly to one of the 6 shipments!
    expect(o.items.every((i) => Boolean(i.shipmentTempId))).toBe(true);
    // Shipment 1 is DHL with custom webtrack URL, Shipment 6 cleaned partial ship date "2026-11-2"
    expect(o.shipments[0].carrier).toBe('DHL');
    expect(o.shipments[0].deliver_date).toBe('');
    expect(o.shipments[5].ship_date).toBe('');
    expect(o.shipments[5].status).toBe('shipped');
  });

  it('parses Example 2 (soccer.com) preserving leading zero 0438256363 and USPS return with missing deliver_date', () => {
    const orders = parseMarkdownOrders(EXAMPLE_2_SOCCER_RETURN);
    expect(orders).toHaveLength(1);
    const o = orders[0];

    expect(o.order_number).toBe('0438256363');
    expect(o.total_amount).toBe(375.32);
    expect(o.items).toHaveLength(2);
    expect(o.items.map((i) => i.size)).toEqual(['9.5', '10']);
    expect(o.shipments).toHaveLength(1);
    expect(o.shipments[0].status).toBe('delivered');
    expect(o.shipments[0].deliver_date).toBe('2026-08-21');

    expect(o.returns).toHaveLength(1);
    expect(o.returns[0].carrier).toBe('USPS');
    expect(o.returns[0].tracking_number).toBe('9202394653041557740945');
    expect(o.returns[0].deliver_date).toBe('');
    expect(o.returns[0].status).toBe('shipped');
  });

  it('parses Example 3 (soccer.com Sokito) with email alias order# and normalizes bare FedEx URL', () => {
    const orders = parseMarkdownOrders(EXAMPLE_3_SOCCER_SOKITO);
    expect(orders).toHaveLength(1);
    const o = orders[0];

    expect(o.order_number).toBe('zding233+soccer-a@gmail.com');
    expect(o.items.map((i) => i.size)).toEqual(['9.5', '10', '10.5']);
    expect(o.shipments[0].tracking_url).toBe(
      'https://fedex.com/fedextrack/wtrk/track?trknbr=385016327906',
    );
    expect(o.shipments[0].status).toBe('delivered');
    expect(o.returns).toHaveLength(0);
  });

  it('parses Example 4 (nike.com) with SKU extraction, S *2 quantity, 3 unshipped items, 4 UPS shipments, and 60-day return window', () => {
    const orders = parseMarkdownOrders(EXAMPLE_4_NIKE);
    expect(orders).toHaveLength(1);
    const o = orders[0];

    expect(o.merchant).toBe('nike.com');
    expect(o.order_number).toBe('C01630469625');
    expect(o.total_amount).toBe(629.11);
    expect(o.return_window_days).toBe(60);
    expect(o.return_window_anchor).toBe('delivery');

    expect(o.items).toHaveLength(14);
    expect(o.items.reduce((s, i) => s + i.quantity, 0)).toBe(15);

    // Check SKU extraction & S *2
    const jordanWhite = o.items.find((i) => i.sku === 'HQ8683-100');
    expect(jordanWhite?.variant).toBe('White');
    const keelyShorts = o.items.find((i) => i.name.includes('Keely Hodgkinson'));
    expect(keelyShorts?.size).toBe('S');
    expect(keelyShorts?.quantity).toBe(2);

    // 4 UPS shipments: Shipment 1 delivered, 2-4 shipped; 3 Nike Tech items unshipped!
    expect(o.shipments).toHaveLength(4);
    expect(o.shipments[0].status).toBe('delivered');
    expect(o.shipments[0].deliver_date).toBe('2026-12-03');
    expect(o.shipments.slice(1).every((s) => s.status === 'shipped')).toBe(true);

    const unshipped = o.items.filter((i) => !i.shipmentTempId);
    expect(unshipped).toHaveLength(3);
    expect(unshipped.map((u) => u.size)).toEqual(['L Tall', 'XL', 'XL Tall']);
  });

  it('supports pasting multiple orders in a single batch', () => {
    const batch = `${EXAMPLE_2_SOCCER_RETURN}\n\n---\n\n${EXAMPLE_3_SOCCER_SOKITO}`;
    const orders = parseMarkdownOrders(batch);
    expect(orders).toHaveLength(2);
    expect(orders[0].order_number).toBe('0438256363');
    expect(orders[1].order_number).toBe('zding233+soccer-a@gmail.com');
  });

  it('exports an order back to clean Markdown matching the template format', () => {
    const db = createSeedDemoDatabase();
    const nike = db.orders.find((o) => o.order_id === 'ord_demo_nike')!;
    const md = exportOrderToMarkdown(
      nike,
      db.items.filter((i) => i.order_id === nike.order_id),
      db.shipments.filter((s) => s.order_id === nike.order_id),
      db.returns.filter((r) => r.order_id === nike.order_id),
    );
    expect(md).toContain('# Order');
    expect(md).toContain('nike.com');
    expect(md).toContain('C01630469625');
    expect(md).toContain('S *2');
    expect(md).toContain('Return window is 60 days after delivery');
  });
});
