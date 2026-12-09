// Small monochrome control glyphs share a 24-unit drawing grid.
const paths: Record<string, string> = {
  play: 'M7 4 L20 12 L7 20 Z',
  book: 'M3 5 Q8 3 12 6 Q16 3 21 5 L21 19 Q16 17 12 20 Q8 17 3 19 Z M12 6 V20',
  list: 'M5 3 H17 L20 6 V21 H5 Z M8 8 H16 M8 12 H17 M8 16 H14',
  sound: 'M3 9 H7 L12 5 V19 L7 15 H3 Z M16 8 Q20 12 16 16 M19 5 Q26 12 19 19',
  help: 'M22 12 A10 10 0 1 1 2 12 A10 10 0 1 1 22 12 M9 9 Q9 6 12 6 Q17 6 15 10 Q14 12 12 13 V14 M12 17 V18',
  pause: 'M7 5 H9 V19 H7 Z M15 5 H17 V19 H15 Z',
  close: 'M5 5 L19 19 M19 5 L5 19',
  flag: 'M5 21 V3 M6 4 H20 L16 8 L20 12 H6',
  shield: 'M12 2 L20 5 V11 Q20 17 12 22 Q4 17 4 11 V5 Z M12 6 V17',
  keep: 'M3 20 V7 H6 V10 H9 V4 H12 V7 H15 V4 H18 V10 H21 V20 Z M10 20 V16 Q12 12 14 16 V20',
  upload: 'M12 16 V3 M7 8 L12 3 L17 8 M4 16 V21 H20 V16',
  repeat: 'M4 10 A8 8 0 1 1 5 17 M4 4 V10 H10',
  check: 'M4 12 L9 17 L20 6',
  bolt: 'M14 2 L4 14 H10 L9 22 L21 9 H14 Z',
  heart: 'M12 21 L3 12 Q-1 4 6 3 Q10 3 12 7 Q15 1 20 4 Q26 8 20 14 Z',
  left: 'M15 5 L8 12 L15 19',
  star: 'M12 2 L14.5 9 L22 12 L14.5 15 L12 22 L9.5 15 L2 12 L9.5 9 Z',
};
const urls = new Map<string, string>();
export function icon(name: string): string {
  let url = urls.get(name);
  if (!url) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 48;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(2, 2);
    ctx.strokeStyle = ctx.fillStyle = '#fff';
    ctx.lineWidth = 1.8;
    ctx.lineCap = ctx.lineJoin = 'round';
    const path = new Path2D(paths[name] ?? paths.star);
    if (['play', 'star', 'pause'].includes(name)) ctx.fill(path);
    else ctx.stroke(path);
    url = canvas.toDataURL();
    urls.set(name, url);
  }
  return '<span aria-hidden="true" class="icon" style="--glyph:url(' + url + ')"></span>';
}

export function esc(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

export function sprite(index: number): string {
  return '<span class="sprite" aria-hidden="true" style="background-position:' +
    ((index % 4) * 100 / 3) + '% ' + (Math.floor(index / 4) * 100 / 3) + '%"></span>';
}

export function button(action: string, label: string, glyph?: string, primary = false): string {
  return '<button type="button" data-action="' + action + '" class="btn ' + (primary ? 'gold' : 'secondary') + '">' +
    (glyph ? icon(glyph) : '') + label + '</button>';
}
