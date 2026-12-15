import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { vi } from 'vitest';

import type { LearnReceipt, LexiconDraft, LexiconEntry } from '../../../shared/lexicon';
import { applyEntry, checkEntry, removeName, undoLearn } from '../../../shared/lexicon';
import type {
  LexiconEditFailure,
  LexiconLocation,
  LexiconLocationFailure,
  MicCalibration,
  MiloBridge,
  MiloConfig,
  MediaAppState,
  SttStatus,
} from '../../../shared/ipc';
import { MILO } from '../../core/milo/milo-bridge';
import { Settings } from './settings';

/**
 * Puente mínimo para la pantalla de ajustes.
 *
 * `getSttStatus` y `clearSttKey` devuelven el estado que diga el test; `setSttKey`
 * se puede hacer fallar sin tocar la red. El léxico vive en memoria y se comporta
 * como el del main: guarda, borra y avisa del cambio.
 */
function createBridge(initial: SttStatus) {
  let status = initial;
  let entries: LexiconEntry[] = [];
  let onChange: ((entries: LexiconEntry[]) => void) | null = null;
  let picked: string | null = null;
  let reject: LexiconEditFailure | null = null;
  let location: LexiconLocation = { file: 'C:\\Documents\\Milo\\lexicon.json', usable: true };
  let moveFailure: LexiconLocationFailure | null = null;
  let folder: string | null = null;
  let config: MiloConfig = { hotkey: 'CommandOrControl+Shift+Space' };
  let calibrationHandler: ((calibration: MicCalibration | undefined) => void) | null = null;

  const bridge = {
    getConfig: vi.fn(async () => config),
    listMediaSessions: vi.fn(async () => []),
    setMediaAppPreference: vi.fn(async (appId: string, name: string, state: MediaAppState) => {
      config = {
        ...config,
        mediaApps: [
          ...(config.mediaApps ?? []).filter((entry) => entry.appId !== appId),
          { appId, name, state },
        ],
      };
      return config;
    }),
    setMicCalibration: vi.fn(async (calibration: MicCalibration) => {
      config = { ...config, micCalibration: calibration };
      calibrationHandler?.(calibration);
      return config;
    }),
    onMicCalibrationChanged: (handler: (calibration: MicCalibration | undefined) => void) => {
      calibrationHandler = handler;
      return () => {
        calibrationHandler = null;
      };
    },
    getSttStatus: vi.fn(async () => status),
    setSttKey: vi.fn(async (key: string) => {
      if (key === 'mala') return { ok: false as const, failure: 'auth' as const };
      status = { configured: true, provider: 'deepgram' as const };
      return { ok: true as const, status };
    }),
    clearSttKey: vi.fn(async () => {
      status = { configured: false, provider: null };
      return status;
    }),
    getLexicon: vi.fn(async () => entries),
    addLexiconEntry: vi.fn(async (draft: LexiconDraft) => {
      if (reject) return { ok: false as const, failure: reject };

      const check = checkEntry(draft);
      if (!check.ok) return { ok: false as const, failure: check.failure };

      const applied = applyEntry(entries, check.entry);
      if (!applied.ok) return { ok: false as const, failure: applied.failure };

      entries = [...applied.entries];
      onChange?.(entries);
      return { ok: true as const, entries, receipt: applied.receipt };
    }),
    undoLearn: vi.fn(async (receipt: LearnReceipt) => {
      entries = undoLearn(entries, receipt);
      onChange?.(entries);
      return { ok: true as const, entries };
    }),
    removeLexiconEntry: vi.fn(async (name: string) => {
      entries = removeName(entries, name);
      onChange?.(entries);
      return { ok: true as const, entries };
    }),
    onLexiconChanged: (handler: (entries: LexiconEntry[]) => void) => {
      onChange = handler;
      return () => {
        onChange = null;
      };
    },
    pickApp: vi.fn(async () => picked),
    getLexiconLocation: vi.fn(async () => location),
    setLexiconLocation: vi.fn(async (folder: string) => {
      if (moveFailure) return { ok: false as const, failure: moveFailure };

      location = {
        file: `${folder}\\lexicon.json`,
        usable: true,
      };
      return { ok: true as const, location };
    }),
    pickFolder: vi.fn(async () => folder),
  } as unknown as MiloBridge;

  return {
    bridge: bridge as unknown as MiloBridge,
    /** El mismo objeto sin el casteo: los tests miran las llamadas de `vi.fn`. */
    raw: bridge,
    get status() {
      return status;
    },
    get entries() {
      return entries;
    },
    set entries(value: LexiconEntry[]) {
      entries = value;
    },
    set picked(value: string | null) {
      picked = value;
    },
    set reject(value: LexiconEditFailure | null) {
      reject = value;
    },
    set folder(value: string | null) {
      folder = value;
    },
    set moveFailure(value: LexiconLocationFailure | null) {
      moveFailure = value;
    },
    get location() {
      return location;
    },
    set location(value: LexiconLocation) {
      location = value;
    },
    /** Simula un cambio hecho en la otra ventana. */
    broadcast(value: LexiconEntry[]) {
      entries = value;
      onChange?.(value);
    },
    set calibration(value: MicCalibration | undefined) {
      config = { ...config, micCalibration: value };
    },
    get config() {
      return config;
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

/**
 * El botón de borrar la clave.
 *
 * Se busca por texto y no por clase porque la pantalla tiene más de un botón
 * discreto (el de mover el léxico) y «el primer `.settings__quiet`» dejaría de
 * ser el de la clave en cuanto se añada otro.
 */
function clearKeyButton(fixture: ComponentFixture<Settings>): HTMLButtonElement | null {
  const buttons = fixture.nativeElement.querySelectorAll(
    '.settings__quiet',
  ) as NodeListOf<HTMLButtonElement>;

  return (
    Array.from(buttons).find((button) => button.textContent?.includes('Borrar la clave')) ?? null
  );
}

describe('Settings', () => {
  it('avisa de que no hay clave y no ofrece borrar', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();

    expect(clearKeyButton(fixture)).toBeNull();
    expect(
      (fixture.nativeElement.querySelector('.settings__input') as HTMLInputElement).placeholder,
    ).toContain('API key');
  });

  it('guarda una clave válida y vacía el campo', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('.settings__input') as HTMLInputElement;
    input.value = 'gsk_buena';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.settings__button') as HTMLButtonElement).click();
    await flush();
    fixture.detectChanges();

    expect(fake.bridge.setSttKey).toHaveBeenCalledWith('gsk_buena');
    // La clave no se queda escrita en la ventana después de guardarla.
    expect(input.value).toBe('');
    expect(fixture.nativeElement.querySelector('.settings__note')?.textContent).toContain(
      'guardada',
    );
  });

  it('no acepta una clave que el proveedor rechaza', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('.settings__input') as HTMLInputElement;
    input.value = 'mala';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.settings__button') as HTMLButtonElement).click();
    await flush();
    fixture.detectChanges();

    const note = fixture.nativeElement.querySelector('.settings__note') as HTMLElement;
    expect(note.getAttribute('data-tone')).toBe('error');
    expect(note.textContent).toContain('no es válida');
    expect(fake.status.configured).toBe(false);
  });

  it('borra la clave guardada', async () => {
    const fake = createBridge({ configured: true, provider: 'deepgram' });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();

    const clear = clearKeyButton(fixture) as HTMLButtonElement;
    expect(clear).not.toBeNull();

    clear.click();
    await flush();
    fixture.detectChanges();

    expect(fake.bridge.clearSttKey).toHaveBeenCalled();
    expect(fake.status.configured).toBe(false);
    expect(clearKeyButton(fixture)).toBeNull();
  });

  it('enseña los destinos de fábrica aunque no haya aprendido nada', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    // Sin la lista de fábrica, no hay forma de saber que «youtube» ya funciona y
    // se acaba añadiendo un alias redundante.
    const seeds = fixture.nativeElement.querySelectorAll('.settings__list--seeds .settings__item');
    expect(seeds.length).toBeGreaterThan(0);
    expect((seeds[0] as HTMLElement).textContent).toContain('youtube');

    expect(
      fixture.nativeElement.querySelector('.settings__list--learned .settings__item'),
    ).toBeNull();
  });

  it('añade una web y la lista se repinta', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    type('Mi Banco', '#lexicon-alias', fixture);
    type('https://bancolombia.com', '#lexicon-destination', fixture);
    (fixture.nativeElement.querySelector('.settings__button--wide') as HTMLButtonElement).click();
    await flush();
    fixture.detectChanges();

    expect(fake.bridge.addLexiconEntry).toHaveBeenCalledWith({
      alias: 'Mi Banco',
      url: 'https://bancolombia.com',
    });

    const items = fixture.nativeElement.querySelectorAll(
      '.settings__list--learned .settings__item',
    );
    expect(items.length).toBe(1);
    expect((items[0] as HTMLElement).textContent).toContain('bancolombia.com');

    // Se enseña el alias normalizado: es el que la gramática buscará al dictarlo.
    const note = fixture.nativeElement.querySelector('.settings__form .settings__note');
    expect(note.getAttribute('data-tone')).toBe('ok');
    expect(note.textContent).toContain('«mi banco»');

    // Los campos se vacían: el alta siguiente no arrastra lo anterior.
    expect((fixture.nativeElement.querySelector('#lexicon-alias') as HTMLInputElement).value).toBe(
      '',
    );
  });

  it('añade un programa con el selector en vez de escribiendo la ruta', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    fake.picked = 'C:\\Apps\\Spotify.exe';

    const program = Array.from(
      fixture.nativeElement.querySelectorAll('.settings__mode') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent?.trim() === 'Programa') as HTMLButtonElement;
    program.click();
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector(
        '.settings__form .settings__row button',
      ) as HTMLButtonElement
    ).click();
    await flush();
    fixture.detectChanges();

    // El campo se rellena con lo elegido, y el usuario lo ve antes de añadir.
    expect(
      (fixture.nativeElement.querySelector('#lexicon-destination') as HTMLInputElement).value,
    ).toBe('C:\\Apps\\Spotify.exe');

    type('spotify', '#lexicon-alias', fixture);
    (fixture.nativeElement.querySelector('.settings__button--wide') as HTMLButtonElement).click();
    await flush();

    expect(fake.bridge.addLexiconEntry).toHaveBeenCalledWith({
      alias: 'spotify',
      path: 'C:\\Apps\\Spotify.exe',
    });
  });

  it('dice por qué no se guardó el destino', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    fake.reject = 'url';

    type('mi banco', '#lexicon-alias', fixture);
    type('file:///c:/secreto', '#lexicon-destination', fixture);
    (fixture.nativeElement.querySelector('.settings__button--wide') as HTMLButtonElement).click();
    await flush();
    fixture.detectChanges();

    const note = fixture.nativeElement.querySelector('.settings__form .settings__note');
    expect(note.getAttribute('data-tone')).toBe('error');
    expect(note.textContent).toContain('http');
    expect(fixture.nativeElement.querySelector('.settings__list--learned')).toBeNull();
  });

  it('quita un nombre de la lista', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.entries = [
      {
        canonical: 'spotify',
        target: { kind: 'url', url: 'https://open.spotify.com/' },
        aliases: [],
      },
    ];
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    // Borrar un programa se lleva sus alias, así que pide dos pulsaciones.
    const remove = fixture.nativeElement.querySelector('.settings__remove') as HTMLButtonElement;
    remove.click();
    fixture.detectChanges();
    expect(remove.textContent?.trim()).toBe('¿Seguro?');
    expect(fake.bridge.removeLexiconEntry).not.toHaveBeenCalled();

    remove.click();
    await flush();
    fixture.detectChanges();

    expect(fake.bridge.removeLexiconEntry).toHaveBeenCalledWith('spotify');
    expect(fake.entries).toEqual([]);
    expect(fixture.nativeElement.querySelector('.settings__list--learned')).toBeNull();
  });

  it('cuenta los alias en la fila y los despliega al pulsarla', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.entries = [
      {
        canonical: 'battle.net',
        target: { kind: 'app', path: 'C:\\Battle.net\\Battle.net.exe' },
        aliases: ['batlenet', 'battleunet'],
      },
      {
        canonical: 'steam',
        target: { kind: 'app', path: 'C:\\Steam\\Steam.exe' },
        aliases: [],
      },
      {
        canonical: 'mi banco',
        target: { kind: 'url', url: 'https://bancolombia.com' },
        aliases: [],
      },
    ];
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    const [battle, steam, bank] = fixture.nativeElement.querySelectorAll('.settings__item');

    // Contraída: el conteo es la única pista de que hay variantes guardadas.
    expect(battle.querySelector('.settings__item-count').textContent.trim()).toBe('2 alias');
    expect(steam.querySelector('.settings__item-count').textContent.trim()).toBe('sin alias');

    // El destino no se repite cuando dice lo mismo que el nombre: «battle.net» y
    // «Battle.net» son la misma palabra, y repetirla era ruido. Cuando sí añade
    // algo —un alias y su dominio— se sigue viendo.
    expect(battle.querySelector('.settings__item-target')).toBeNull();
    expect(steam.querySelector('.settings__item-target')).toBeNull();
    expect(bank.querySelector('.settings__item-target').textContent.trim()).toBe('bancolombia.com');
    expect(fixture.nativeElement.querySelector('.settings__aliases')).toBeNull();

    // Sin alias no hay nada que desplegar, así que la fila no es un botón vivo.
    expect((steam.querySelector('.settings__item-toggle') as HTMLButtonElement).disabled).toBe(
      true,
    );

    (battle.querySelector('.settings__item-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.settings__alias')).toHaveLength(2);
  });

  it('guarda con Enter, que es lo que hace una persona al acabar de escribir', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    type('mi banco', '#lexicon-alias', fixture);
    type('https://bancolombia.com', '#lexicon-destination', fixture);

    const destination = fixture.nativeElement.querySelector(
      '#lexicon-destination',
    ) as HTMLInputElement;
    destination.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    fixture.detectChanges();

    expect(fake.bridge.addLexiconEntry).toHaveBeenCalledWith({
      alias: 'mi banco',
      url: 'https://bancolombia.com',
    });
  });

  it('enseña dónde se guarda el léxico', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.location = { file: 'C:\\Users\\ana\\Documents\\Milo\\lexicon.json', usable: true };
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lugar');

    // La carpeta, no el archivo: la tarjeta habla de dónde vive todo.
    expect(fixture.nativeElement.querySelector('.settings__path').textContent).toContain(
      'Documents\\Milo',
    );
  });

  it('avisa cuando la carpeta del léxico no está (disco desconectado)', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.location = { file: 'E:\\Milo\\lexicon.json', usable: false };
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lugar');

    const warning = fixture.nativeElement.querySelector(
      '.settings__location .settings__note[data-tone="error"]',
    );
    expect(warning).not.toBeNull();
    expect(warning.textContent).toContain('No encuentro esa carpeta');
  });

  it('mueve el léxico a la carpeta elegida', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.folder = 'D:\\Milo';
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lugar');

    const change = fixture.nativeElement.querySelector(
      '.settings__location .settings__quiet',
    ) as HTMLButtonElement;
    change.click();
    await flush();
    fixture.detectChanges();

    expect(fake.bridge.setLexiconLocation).toHaveBeenCalledWith('D:\\Milo');
    expect(fixture.nativeElement.querySelector('.settings__path').textContent).toContain(
      'D:\\Milo',
    );

    const note = fixture.nativeElement.querySelector('.settings__location .settings__note');
    expect(note.getAttribute('data-tone')).toBe('ok');
    expect(note.textContent).toContain('Se movió todo');
  });

  it('no mueve el léxico si en esa carpeta ya hay uno', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.folder = 'D:\\Milo';
    fake.moveFailure = 'exists';
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lugar');

    (
      fixture.nativeElement.querySelector(
        '.settings__location .settings__quiet',
      ) as HTMLButtonElement
    ).click();
    await flush();
    fixture.detectChanges();

    const note = fixture.nativeElement.querySelector('.settings__location .settings__note');
    expect(note.getAttribute('data-tone')).toBe('error');
    expect(note.textContent).toContain('ya tiene un lexicon.json');

    // Y la ruta que se enseña sigue siendo la de siempre: no se movió nada.
    expect(fixture.nativeElement.querySelector('.settings__path').textContent).toContain(
      'C:\\Documents\\Milo',
    );
  });

  it('se entera de un cambio hecho en la otra ventana', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'lexico');

    // Dos renderers y un solo archivo (D12): sin el aviso, esta ventana seguiría
    // enseñando la lista vieja hasta reiniciar.
    fake.broadcast([
      {
        canonical: 'mi banco',
        target: { kind: 'url', url: 'https://bancolombia.com' },
        aliases: [],
      },
    ]);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('.settings__list--learned .settings__item').textContent,
    ).toContain('mi banco');
  });

  it('cada categoría enseña lo suyo y nada más', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();

    // La clave es lo primero que se pide, así que es la categoría inicial.
    expect(fixture.nativeElement.querySelector('#stt-key')).not.toBeNull();

    openTab(fixture, 'lexico');
    expect(fixture.nativeElement.querySelector('#lexicon-alias')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#stt-key')).toBeNull();

    openTab(fixture, 'lugar');
    expect(fixture.nativeElement.textContent).toContain('Dónde guarda todo lo de Milo');
    expect(fixture.nativeElement.querySelector('#lexicon-alias')).toBeNull();

    openTab(fixture, 'medios');
    expect(fixture.nativeElement.textContent).toContain('Qué programas son reproductores');
    expect(fixture.nativeElement.textContent).toContain('Todavía no ha visto ningún reproductor');
    expect(fixture.nativeElement.querySelector('#stt-key')).toBeNull();
  });

  it('no abre el micrófono al entrar en la categoría', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();

    // Esta ventana no toca el micrófono si no se pide: abrirlo al entrar pondría
    // a Milo a medir la habitación, y con gente delante eso es escuchar de más.
    expect(fixture.nativeElement.querySelector('#mic-gain')).toBeNull();

    openTab(fixture, 'micro');
    await flush();
    fixture.detectChanges();

    // Entrar enseña la prueba, no la empieza.
    expect(fixture.nativeElement.textContent).toContain('Empezar la prueba');
    expect(fixture.nativeElement.querySelector('.settings__reading')).toBeNull();
    expect(fake.raw.setMicCalibration).not.toHaveBeenCalled();
  });

  it('avisa en vez de quedarse callado cuando el entorno no da micrófono', async () => {
    // En jsdom no hay `getUserMedia`; en la app pasaría lo mismo sin permiso.
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();

    openTab(fixture, 'micro');
    await flush();
    fixture.detectChanges();

    startMeasurement(fixture);
    await flush();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('no me da acceso al micrófono');
  });

  it('arranca en el nivel ya guardado y lo vuelve a guardar al soltar', async () => {
    const fake = createBridge({ configured: false, provider: null });
    fake.calibration = {
      gain: 3,
      deviceId: 'mic-1',
      deviceLabel: 'Micro de prueba',
      calibratedAt: '2026-11-16T10:00:00.000Z',
    };

    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();

    openTab(fixture, 'micro');
    await flush();
    fixture.detectChanges();

    const slider = fixture.nativeElement.querySelector('#mic-gain') as HTMLInputElement;
    // El nivel guardado se ve sin tener que recordarlo.
    expect(slider.value).toBe('3');

    slider.value = '5';
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
    await flush();
    fixture.detectChanges();

    // Mover el deslizante no puede pisar el micro que se calibró: sin etiqueta,
    // `sameMicrophone` daría por bueno cualquier micro y el recorte medido se
    // aplicaría a ciegas sobre uno más potente.
    expect(fake.raw.setMicCalibration).toHaveBeenCalledWith(
      expect.objectContaining({
        gain: 5,
        deviceId: 'mic-1',
        deviceLabel: 'Micro de prueba',
        calibratedAt: '2026-11-16T10:00:00.000Z',
        promptedAt: undefined,
      }),
    );
    expect(fixture.nativeElement.textContent).toContain('Guardado ×5');
  });

  it('no enseña el párrafo hasta que la prueba empieza', async () => {
    const fake = createBridge({ configured: false, provider: null });
    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();

    openTab(fixture, 'micro');
    await flush();
    fixture.detectChanges();

    // En jsdom no hay micrófono, así que la prueba no puede empezar: el párrafo
    // es parte de la prueba, y sin prueba no hay nada que leer.
    expect(fixture.nativeElement.querySelector('.settings__reading')).toBeNull();
  });

  it('una app de medios se activa y se bloquea con la casilla', async () => {
    const fake = createBridge({ configured: false, provider: null });
    await fake.raw.setMediaAppPreference('Spotify.exe', 'Spotify', 'active');

    TestBed.configureTestingModule({
      imports: [Settings],
      providers: [{ provide: MILO, useValue: fake.bridge }],
    });

    const fixture = TestBed.createComponent(Settings);
    await flush();
    fixture.detectChanges();
    openTab(fixture, 'medios');

    const box = fixture.nativeElement.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box).not.toBeNull();
    expect(box.checked).toBe(true);

    box.checked = false;
    box.dispatchEvent(new Event('change'));
    await flush();
    fixture.detectChanges();

    expect(fake.raw.setMediaAppPreference).toHaveBeenLastCalledWith(
      'Spotify.exe',
      'Spotify',
      'blocked',
    );
    expect(box.checked).toBe(false);
  });
});

/** Pulsa el botón que abre el micrófono y empieza la prueba. */
function startMeasurement(fixture: ComponentFixture<Settings>): void {
  const buttons = fixture.nativeElement.querySelectorAll(
    '.settings__button',
  ) as NodeListOf<HTMLButtonElement>;

  const button = Array.from(buttons).find((item) =>
    item.textContent?.includes('Empezar la prueba'),
  );

  button?.click();
  fixture.detectChanges();
}

/** Abre una categoría de ajustes como lo haría una persona. */
function openTab(
  fixture: ComponentFixture<Settings>,
  tab: 'voz' | 'micro' | 'lexico' | 'lugar' | 'medios',
): void {
  // Por el texto y no por el índice: añadir una pestaña no puede mover las demás
  // y hacer que un test abra la equivocada sin avisar.
  const labels = {
    voz: 'Voz',
    micro: 'Micrófono',
    lexico: 'Lo que entiende',
    lugar: 'Dónde guarda',
    medios: 'Reproductores',
  } as const;

  const buttons = fixture.nativeElement.querySelectorAll(
    '.settings__tab',
  ) as NodeListOf<HTMLButtonElement>;

  const button = Array.from(buttons).find((item) => item.textContent?.trim() === labels[tab]);

  button?.click();
  fixture.detectChanges();
}

/** Escribe en un campo como lo haría una persona: valor y evento `input`. */
function type(value: string, selector: string, fixture: ComponentFixture<Settings>): void {
  const input = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}
