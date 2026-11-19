import { describe, expect, it } from 'vitest';

import { parseDialog, parseWindows } from './accessibility';

describe('parseDialog', () => {
  it('lee la pregunta y sus botones', () => {
    const raw = JSON.stringify({
      question: '¿Quieres guardar tu trabajo?',
      buttons: ['Guardar', 'No guardar', 'Cancelar'],
    });

    expect(parseDialog(raw)).toEqual({
      question: '¿Quieres guardar tu trabajo?',
      buttons: ['Guardar', 'No guardar', 'Cancelar'],
    });
  });

  it('devuelve nada cuando el puente no encontró aviso', () => {
    expect(parseDialog('null')).toBeUndefined();
    expect(parseDialog('')).toBeUndefined();
    expect(parseDialog('basura')).toBeUndefined();
  });

  it('descarta un aviso sin pregunta o sin botones', () => {
    expect(parseDialog(JSON.stringify({ question: '  ', buttons: ['Guardar'] }))).toBeUndefined();
    expect(parseDialog(JSON.stringify({ question: '¿Guardar?', buttons: [] }))).toBeUndefined();
    expect(
      parseDialog(JSON.stringify({ question: '¿Guardar?', buttons: ['Guardar', '', 3] })),
    ).toEqual({ question: '¿Guardar?', buttons: ['Guardar'] });
  });
});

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
