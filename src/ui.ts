// Small control glyphs share a 24-unit coordinate system.
const paths: Record<string, string> = {
  badge: 'M12 2 22 21 12 16 2 21Z M12 8V16',
  play: 'M6 3 21 12 6 21Z',
  arrow: 'M3 12h17 M14 5l7 7-7 7',
  help: 'M12 2a10 10 0 1 0 .01 0 M9.3 8.7a2.8 2.8 0 1 1 5.4 1.1c-.7 1.4-2.7 1.7-2.7 3.8 M12 17v.5',
  settings: 'M3 7h6 M15 7h6 M3 17h10 M19 17h2 M12 4a3 3 0 1 0 .01 0 M16 14a3 3 0 1 0 .01 0',
  pause: 'M8 4v16 M16 4v16',
  sound: 'M3 9h4l5-4v14l-5-4H3Z M15 8q4 4 0 8 M18 5q7 7 0 14',
  keyboard: 'M2 5h20v14H2Z M5 9h1m3 0h1m3 0h1m3 0h1 M6 14h2m2 0h7',
  cross: 'M12 2v5 M12 17v5 M2 12h5 M17 12h5 M5 8V5h3m8 0h3v3m0 8v3h-3m-8 0H5v-3',
  trophy: 'M7 3h10v5q0 7-5 7T7 8Z M7 5H3v2q0 5 5 5m9-7h4v2q0 5-5 5 M12 15v4m-4 2h8',
  shield: 'M12 2 21 6v5q0 7-9 11-9-4-9-11V6Z M8 12l3 3 5-6',
  repeat: 'M5 8a8 8 0 1 1-1 6 M4 3v6h6',
  close: 'M5 5l14 14 M19 5 5 19',
  bolt: 'M14 2 4 14h7l-1 8 10-13h-7Z',
  chevron: 'm9 5 7 7-7 7',
};

export function icon(name: string): string {
  return '<svg class="icon" viewBox="0 0 24 24" fill="' + (name === 'play' ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="' + (name === 'pause' ? '3.6' : '1.7') +
    '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="' + paths[name] + '"/></svg>';
}

export function action(id: string, label: string, glyph?: string, style = 'button') {
  return '<button type="button" data-action="' + id + '" class="' + style + '">' +
    (glyph ? icon(glyph) : '') + '<span>' + label + '</span></button>';
}

export function showLetterSlots(row: HTMLElement, length: number, typed: string) {
  if (row.childElementCount !== length) {
    row.replaceChildren(...Array.from({ length }, () => document.createElement('span')));
  }
  if (row.textContent === typed) return;
  for (let i = 0; i < length; i++) {
    const letter = typed[i] ?? '';
    if (row.children[i].textContent !== letter) row.children[i].textContent = letter;
  }
}
