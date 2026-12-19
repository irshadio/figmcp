// Small phone screens built in code, shared by the generators' tests.
const solid = (color) => ({ type: 'SOLID', visible: true, color });
export const white = { r: 1, g: 1, b: 1, a: 1 };
export const ink = { r: 0.43, g: 0.44, b: 0.57, a: 1 };
export const dark = { r: 0.16, g: 0.11, b: 0.08, a: 1 };
export const line = { r: 0.9, g: 0.88, b: 0.86, a: 1 };
export const brand = { r: 0.24, g: 0.23, b: 0.85, a: 1 };
const grey = { r: 0.6, g: 0.6, b: 0.6, a: 1 };
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="#6E7191" d="M2 2h16v16H2z"/></svg>';

let nextId = 1;
const id = () => `8:${nextId++}`;

export function text(characters, { size = 13, w = 60, color = ink, ...rest } = {}) {
  return {
    id: id(), name: characters, type: 'TEXT', x: 0, y: 0, width: w, height: Math.round(size * 1.4), characters,
    textAutoResize: 'WIDTH_AND_HEIGHT', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG',
    segments: [{ characters, fontSize: size, fontName: { family: 'Inter', style: 'Regular' }, fontWeight: 400,
      lineHeight: { unit: 'PIXELS', value: Math.round(size * 1.4) }, fills: [solid(color)] }],
    ...rest,
  };
}

export function frame(name, { w, h, mode = null, children = [], ...rest }) {
  return { id: id(), name, type: 'FRAME', x: 0, y: 0, width: w, height: h, layoutMode: mode, children,
    primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'CENTER', ...rest };
}

const icon = (name, x, y) => ({ ...frame(name, { x, y, w: 20, h: 20 }), svg: ICON });

/** A row of chips, the first selected. */
export function chips(names, selected = 0) {
  let x = 20;
  const items = names.map((n, i) => {
    const label = text(n, { size: 14, w: n.length * 7, color: i === selected ? white : ink, x: x + 16, y: 108 });
    const chip = frame('Chip', {
      x, y: 100, w: n.length * 7 + 32, h: 36, mode: 'HORIZONTAL', paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8,
      cornerRadius: 18, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', type: 'INSTANCE',
      fills: [solid(i === selected ? dark : white)], ...(i === selected ? {} : { strokes: [solid(line)], strokeWeight: 1, strokeAlign: 'INSIDE' }),
      children: [label],
    });
    x += chip.width + 8;
    return chip;
  });
  return frame('Categories', { x: 20, y: 100, w: x - 28, h: 36, mode: 'HORIZONTAL', itemSpacing: 8, layoutSizingHorizontal: 'HUG', children: items });
}

/** A column screen: a header, messages, and a composer with a message field at the bottom. */
export function chatScreen() {
  const header = frame('Header', { w: 390, h: 64, mode: 'HORIZONTAL', paddingLeft: 16, fills: [solid(white)], layoutSizingHorizontal: 'FILL',
    children: [text('Support', { size: 17, color: dark })] });
  const messages = frame('Messages', { y: 64, w: 390, h: 700, mode: 'VERTICAL', itemSpacing: 8, layoutSizingHorizontal: 'FILL',
    children: [text('Hello'), text('How can we help?', { w: 120 })] });
  const field = frame('Message input', { x: 16, y: 782, w: 358, h: 44, mode: 'HORIZONTAL', paddingLeft: 12, cornerRadius: 22,
    fills: [solid(line)], layoutSizingHorizontal: 'FILL', children: [text('Type a message', { w: 110, color: grey })] });
  const composer = frame('Composer', { y: 764, w: 390, h: 80, mode: 'HORIZONTAL', paddingLeft: 16, paddingRight: 16,
    fills: [solid(white)], layoutSizingHorizontal: 'FILL', children: [field] });
  return frame('Chat', { w: 390, h: 844, mode: 'VERTICAL', fills: [solid(white)], children: [header, messages, composer] });
}

/** Sections drawn in place: a hero, a card tucked 6 under it, offers, and a tab bar at the bottom. */
export function travelScreen() {
  const hero = frame('Top', { x: 0, y: 0, w: 390, h: 100, fills: [solid(dark)], children: [text('Hello', { x: 20, y: 50, color: white })] });
  const card = frame('Card', { x: 20, y: 94, w: 350, h: 200, fills: [solid(white)], children: [text('Booking', { x: 40, y: 110 })] });
  const offers = frame('Offers', { x: 20, y: 320, w: 350, h: 200, fills: [solid(white)], children: [text('Offers for you', { w: 100, x: 40, y: 330 })] });
  const tab = (label, i) => frame('Tab', { x: i * 78, y: 770, w: 78, h: 64, mode: 'VERTICAL', children: [text(label, { w: 50, x: i * 78 + 14, y: 790 })] });
  const tabs = frame('Tab bar', { x: 0, y: 764, w: 390, h: 80, mode: 'HORIZONTAL', fills: [solid(white)],
    children: ['Home', 'Search', 'Trips', 'Inbox', 'Profile'].map(tab) });
  return frame('Travel', { w: 390, h: 844, fills: [solid(white)], children: [hero, card, offers, tabs] });
}

/** A column screen with a search field, a selectable chip row and a carousel wider than the screen. */
export function shopScreen() {
  const field = frame('Search field', { w: 350, h: 52, mode: 'HORIZONTAL', itemSpacing: 10, paddingLeft: 16, paddingRight: 16,
    cornerRadius: 14, strokes: [solid(line)], strokeWeight: 1, fills: [solid(white)], layoutSizingHorizontal: 'FILL',
    children: [icon('Search icon', 20, 17), text('Search coffee, tea', { size: 15, w: 140, color: grey, x: 50, y: 15 })] });
  const tile = (i) => frame(`Offer ${i}`, { x: 16 + i * 292, y: 0, w: 280, h: 120, fills: [solid(brand)], cornerRadius: 12,
    children: [text(`Offer number ${i}`, { size: 16, color: white, x: 30 + i * 292, y: 20 })] });
  const row = frame('Row', { w: 604, h: 120, mode: 'HORIZONTAL', itemSpacing: 12, layoutSizingHorizontal: 'HUG', children: [tile(0), tile(1)] });
  const head = { ...text('Offers for you', { size: 18, color: dark }), layoutSizingHorizontal: 'FILL' };
  const offers = frame('Offers', { w: 350, h: 150, mode: 'VERTICAL', itemSpacing: 8, counterAxisAlignItems: 'MIN', layoutSizingHorizontal: 'FILL',
    children: [head, row] });
  return frame('Shop', { w: 390, h: 844, mode: 'VERTICAL', itemSpacing: 16, paddingLeft: 20, paddingRight: 20, paddingTop: 20,
    counterAxisAlignItems: 'MIN', fills: [solid(white)], children: [field, chips(['Hot drinks', 'Iced', 'Pastries']), offers] });
}
