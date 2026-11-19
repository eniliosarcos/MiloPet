import { describe, expect, it } from 'vitest';

import { parseWindows } from './accessibility';

describe('parseWindows', () => {
  it('lee una ventana con sus pestañas', () => {
    const raw = JSON.stringify([
      {
        title: 'Tablero - JIRA - Google Chrome',
        processId: 14480,
        className: 'Chrome_WidgetWin_1',
        tabs: ['Figma', 'Discord', 'Tablero - JIRA'],
      },
    ]);

    expect(parseWindows(raw)).toEqual([
      {
        title: 'Tablero - JIRA - Google Chrome',
        processId: 14480,
        className: 'Chrome_WidgetWin_1',
        tabs: ['Figma', 'Discord', 'Tablero - JIRA'],
      },
    ]);
  });

  it('acepta un objeto suelto: PowerShell desenvuelve los arrays de uno', () => {
    const raw = JSON.stringify({
      title: 'Spotify Free',
      processId: 17224,
      className: 'Chrome_WidgetWin_1',
      tabs: [],
    });

    expect(parseWindows(raw)).toHaveLength(1);
    expect(parseWindows(raw)[0]?.tabs).toEqual([]);
  });

  it('descarta lo que no se puede nombrar o está roto', () => {
    const raw = JSON.stringify([
      { title: '   ', processId: 10, className: 'X', tabs: [] },
      { title: 'Sin proceso', processId: '10', className: 'X', tabs: [] },
      { title: 'Sin clase', processId: 11, className: '', tabs: [] },
      { title: 'Pestañas sucias', processId: 12, className: 'X', tabs: ['buena', '', 7] },
      'basura',
      null,
    ]);

    expect(parseWindows(raw)).toEqual([
      { title: 'Pestañas sucias', processId: 12, className: 'X', tabs: ['buena'] },
    ]);
  });

  it('devuelve nada si la salida no es JSON', () => {
    expect(parseWindows('no soy json')).toEqual([]);
  });
});
