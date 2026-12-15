import type { DestinationMap } from './destinations';
import {
  matchesLabel,
  nameScore,
  nearestName,
  normalizePhrase,
  parseAnswer,
  parseCommand,
} from './grammar';

/**
 * La gramática se prueba con frases escritas a mano, que es exactamente lo que
 * llega desde el proveedor de voz después de transcribir. Los casos que importan
 * son los de "esto no es lo que quise decir": un falso positivo abre una web que
 * nadie pidió.
 */

const destinations: DestinationMap = {
  youtube: { kind: 'url', url: 'https://youtube.com' },
  python: { kind: 'url', url: 'https://python.org' },
  spotify: { kind: 'app', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
};

const parse = (phrase: string) => parseCommand(phrase, destinations);

describe('normalizePhrase', () => {
  it('quita acentos, mayúsculas y puntuación', () => {
    expect(normalizePhrase('Ábreme YouTube, por favor.')).toBe('abreme youtube por favor');
  });

  it('conserva el punto de un dominio y se come el final', () => {
    expect(normalizePhrase('Abre youtube.com.')).toBe('abre youtube.com');
  });

  it('se queda con la primera frase cuando la orden se repite', () => {
    // Medido en la ventana real: quien cree que no le oyeron repite dentro de la
    // misma escucha y llega «abre curseforge. abre curse forge.» — dos frases
    // pegadas, ningún nombre que encaje y un eco sin sentido. Milo hace una acción
    // por dictado, así que vale la primera.
    expect(parse('abre spotify. abre spotify')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
  });

  it('no parte un dominio por su punto', () => {
    // El corte exige punto seguido de espacio: «youtube.com» no lo tiene.
    expect(parse('abre youtube.com')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });
  });

  it('toma el verbo de la primera pasada cuando el reintento lo pierde', () => {
    // Medido en la ventana real: la primera pasada acierta el verbo y destroza el
    // nombre; el reintento, en otro idioma, escribe el nombre entero y pierde el
    // verbo. El verbo ya se entendió: no se vuelve a pedir (D48).
    expect(parseCommand('spotify', destinations, 'abre spotyfy')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
  });

  it('el verbo del reintento manda sobre el de la primera pasada', () => {
    // Si la segunda pasada trae verbo, es el que vale: se dijo dos veces y la
    // última es la que el usuario acaba de repetir.
    expect(parseCommand('cierra spotify', destinations, 'abre spotyfy').kind).toBe('close');
  });
});

describe('parseAnswer', () => {
  it('reconoce las tres respuestas, con acento o sin él', () => {
    expect(parseAnswer('sí')).toEqual({ kind: 'yes' });
    expect(parseAnswer('Sí.')).toEqual({ kind: 'yes' });
    // La respuesta no necesita ser la frase entera: "sí, ábrelo" ya dice sí.
    expect(parseAnswer('sí, ábrelo')).toEqual({ kind: 'yes' });

    expect(parseAnswer('no')).toEqual({ kind: 'no' });
    expect(parseAnswer('no, gracias')).toEqual({ kind: 'no' });

    expect(parseAnswer('cancela')).toEqual({ kind: 'cancel' });
    expect(parseAnswer('Cancelar.')).toEqual({ kind: 'cancel' });
    expect(parseAnswer('cancélalo')).toEqual({ kind: 'cancel' });
  });

  it('elige una fila por número, con artículo o con ordinal', () => {
    for (const phrase of ['uno', 'el uno', 'primero', 'la primera', '1']) {
      expect(parseAnswer(phrase)).toEqual({ kind: 'pick', position: 1 });
    }

    expect(parseAnswer('el dos')).toEqual({ kind: 'pick', position: 2 });
    expect(parseAnswer('la segunda')).toEqual({ kind: 'pick', position: 2 });
    expect(parseAnswer('opción tres')).toEqual({ kind: 'pick', position: 3 });
    expect(parseAnswer('el 4')).toEqual({ kind: 'pick', position: 4 });
  });

  it('pide la siguiente tanda', () => {
    for (const phrase of ['otros', 'las otras', 'siguiente', 'más', 'otro']) {
      expect(parseAnswer(phrase)).toEqual({ kind: 'more' });
    }
  });

  it('no inventa un no cuando la respuesta no es ninguna de las tres', () => {
    // El conjunto es cerrado (D6): un «vale» no confirma abrir algo.
    expect(parseAnswer('vale')).toBeNull();
    expect(parseAnswer('claro')).toBeNull();
    expect(parseAnswer('pues no sé')).toBeNull();
    expect(parseAnswer('   ')).toBeNull();
    // Un número fuera de las filas visibles lo descarta quien pregunta, no esto.
    expect(parseAnswer('doce')).toBeNull();
  });

  it('entiende la respuesta aunque la puntuación vaya pegada', () => {
    // Medido: «No. Cierra, no.» llegaba como `no. cierra no`, y `no.` no es `no`,
    // así que Milo seguía preguntando después de que le dijeran que no.
    expect(parseAnswer('No. Cierra, no.')).toEqual({ kind: 'no' });
    expect(parseAnswer('Sí, ábrelo.')).toEqual({ kind: 'yes' });
    expect(parseAnswer('¡Cancela!')).toEqual({ kind: 'cancel' });
  });
});

describe('parseCommand', () => {
  it('entiende abrir un sitio del mapa', () => {
    expect(parse('abre youtube')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });
  });

  it('entiende abrir un programa del mapa', () => {
    expect(parse('abre spotify')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
  });

  it('se come el artículo, el ruido y las cortesías de alrededor', () => {
    for (const phrase of [
      'abre la web de youtube',
      'abre la pagina de youtube',
      'abre youtube, por favor',
      'abre el youtube',
      'Milo, abre youtube',
      'oye Milo, abre youtube',
      'por favor abre youtube',
    ]) {
      expect(parse(phrase)).toEqual({
        kind: 'action',
        action: { kind: 'openUrl', url: 'https://youtube.com' },
      });
    }
  });

  it('se come el nombre de llamada mal transcrito', () => {
    // Medido en la ventana real: «milo, abre steam» llegó como «vilo, avrestin».
    for (const phrase of ['vilo, abre spotify', 'mimo, abre spotify', 'milo abre spotify']) {
      expect(parse(phrase)).toEqual({
        kind: 'action',
        action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
      });
    }
  });

  it('separa un verbo pegado al objeto', () => {
    // El proveedor une palabras cuando no hay pausa: «abresteam», «cierraspotify».
    expect(parse('abrespotify')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
    expect(parse('abreyoutube')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });

    // Cuando el resto no es un nombre exacto, la separación sigue valiendo: lo
    // que sale es el objeto, no la palabra entera.
    const pegado = parse('abrestim');
    expect(pegado.kind).toBe('unknown-target');
    expect(pegado).toMatchObject({ verb: 'open', target: 'stim' });
  });

  it('separa el verbo aunque venga a una edición, como el resto de la gramática', () => {
    // «avrestin» es lo que llegó al decir «abre steam»: «avre» está a una edición
    // de «abre», y el resto es el objeto.
    const conSteam: DestinationMap = {
      ...destinations,
      steam: { kind: 'app', path: 'C:\\Steam\\Steam.exe' },
    };

    expect(parseCommand('avresteam', conSteam)).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Steam\\Steam.exe' },
    });
  });

  it('no parte una palabra que solo se parece a un verbo', () => {
    // «abraza» no lleva ningún verbo delante con un objeto detrás: adivinar ahí
    // abriría cosas que nadie pidió.
    expect(parse('abraza el arbol')).toEqual({ kind: 'unknown-verb' });
    expect(parse('abre')).toEqual({ kind: 'missing-target', verb: 'open' });
  });

  it('no se come una palabra que forma parte del nombre', () => {
    const conNombreLargo: DestinationMap = {
      ...destinations,
      'mi banco': { kind: 'url', url: 'https://banco.example' },
    };

    expect(parseCommand('abre mi banco', conNombreLargo)).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://banco.example' },
    });
  });

  it('abre un dominio dictado sin obligar a decir la palabra mapa', () => {
    expect(parse('abre python.org')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://python.org' },
    });
  });

  it('entiende mover a Milo a una pantalla, con número o con palabra', () => {
    for (const phrase of ['mueve a milo a la pantalla 2', 'mueve a la pantalla dos']) {
      expect(parse(phrase)).toEqual({
        kind: 'action',
        action: { kind: 'moveMilo', screen: 2 },
      });
    }
  });

  it('pide la pantalla cuando se la piden sin número', () => {
    expect(parse('mueve a milo')).toEqual({ kind: 'missing-target', verb: 'move' });
  });

  it('pide el objeto cuando solo hay verbo', () => {
    expect(parse('abre')).toEqual({ kind: 'missing-target', verb: 'open' });
    // "por favor" a secas tampoco es un destino: es no haber dicho qué.
    expect(parse('abre por favor')).toEqual({ kind: 'missing-target', verb: 'open' });
  });

  it('dice que no conoce un destino en vez de inventarlo, y pregunta con la pista', () => {
    // "espotifai" está más lejos de lo que se atreve a abrir, pero lo bastante
    // cerca para preguntar en vez de mandar a ajustes.
    expect(parse('abre el espotifai')).toEqual({
      kind: 'unknown-target',
      verb: 'open',
      target: 'espotifai',
      suggestion: 'spotify',
    });
  });

  it('abre el nombre a una letra de distancia: la misma orden llega así por voz', () => {
    // Medido en la ventana real: de cinco intentos, la orden llegó como
    // "spotify", "sputify" y "putifique".
    expect(parse('abre sputify')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
  });

  it('recorta las palabras que se pegaron al final del nombre', () => {
    // "abre spotify ponme música" dichas de corrido llegan como un solo objeto.
    // El recorte se marca: es la única coincidencia que puede estar mirando el
    // mapa equivocado, y quien ejecuta la contrasta con lo instalado.
    expect(parse('abre spotify ponme musica')).toMatchObject({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
      trimmed: true,
    });
  });

  it('no marca recorte cuando el nombre coincide entero', () => {
    expect(parse('abre spotify')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
  });

  it('no elige cuando dos nombres están igual de cerca', () => {
    // "caza" está a una letra de "casa" y de "cama": elegir una sería adivinar.
    const ambiguo: DestinationMap = {
      casa: { kind: 'url', url: 'https://casa.example' },
      cama: { kind: 'url', url: 'https://cama.example' },
    };

    expect(parseCommand('abre caza', ambiguo)).toEqual({
      kind: 'unknown-target',
      verb: 'open',
      target: 'caza',
    });
  });

  it('no sugiere nada cuando el parecido está demasiado lejos', () => {
    expect(parse('abre el microondas')).toEqual({
      kind: 'unknown-target',
      verb: 'open',
      target: 'microondas',
    });
  });

  it('reconoce cerrar con su objeto y apagar el equipo con su objeto', () => {
    expect(parse('cierra spotify')).toEqual({ kind: 'close', target: 'spotify' });
    // Apagar se entiende, pero no se ejecuta al entenderlo: la pregunta resuelve
    // y solo un sí llega al main (5.3g). Sin tiempo, es un minuto.
    expect(parse('apaga')).toEqual({ kind: 'powerOff', minutes: 1 });
    expect(parse('apaga el ordenador')).toEqual({ kind: 'powerOff', minutes: 1 });
    expect(parse('apaga la pc')).toEqual({ kind: 'powerOff', minutes: 1 });
    expect(parse('apaga el equipo por favor')).toEqual({ kind: 'powerOff', minutes: 1 });
  });

  it('reconoce apagar el equipo dentro de un tiempo', () => {
    expect(parse('apaga el equipo en 10 minutos')).toEqual({ kind: 'powerOff', minutes: 10 });
    expect(parse('apaga en 5 min')).toEqual({ kind: 'powerOff', minutes: 5 });
    expect(parse('apaga el equipo en media hora')).toEqual({ kind: 'powerOff', minutes: 30 });
    expect(parse('apaga el equipo en un cuarto de hora')).toEqual({
      kind: 'powerOff',
      minutes: 15,
    });
    expect(parse('apaga el equipo en tres cuartos de hora')).toEqual({
      kind: 'powerOff',
      minutes: 45,
    });
    expect(parse('apaga el equipo en una hora')).toEqual({ kind: 'powerOff', minutes: 60 });
    expect(parse('apaga el equipo en 2 horas')).toEqual({ kind: 'powerOff', minutes: 120 });
    expect(parse('apaga el equipo en hora y media')).toEqual({ kind: 'powerOff', minutes: 90 });
    expect(parse('apaga el equipo en una hora y media')).toEqual({
      kind: 'powerOff',
      minutes: 90,
    });
    expect(parse('apaga el equipo en treinta y cinco minutos')).toEqual({
      kind: 'powerOff',
      minutes: 35,
    });
  });

  it('un tiempo que no se entiende o se sale de un día no apaga por defecto', () => {
    expect(parse('apaga el equipo en 25 horas')).toEqual({ kind: 'unknown-time' });
    expect(parse('apaga el equipo en cero minutos')).toEqual({ kind: 'unknown-time' });
    expect(parse('apaga el equipo en 10')).toEqual({ kind: 'unknown-time' });
    expect(parse('apaga el equipo en mucho rato')).toEqual({ kind: 'unknown-time' });
    // Un tiempo sobre la música no se finge: pausar no se programa.
    expect(parse('apaga la música en 10 minutos')).toEqual({
      kind: 'unsupported-verb',
      verb: 'shutdown',
    });
  });

  it('«apaga la música» y «apaga spotify» pausan; la mezcla no apaga', () => {
    expect(parse('apaga la música')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('apaga la canción')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('apaga spotify')).toEqual({
      kind: 'media',
      command: 'pause',
      target: 'spotify',
    });
    expect(parse('apaga la luz')).toEqual({ kind: 'media', command: 'pause', target: 'luz' });
    // Dos lecturas a la vez: no se resuelve por suposición.
    expect(parse('apaga el equipo de música')).toEqual({
      kind: 'unsupported-verb',
      verb: 'shutdown',
    });
  });

  it('reconoce cancelar el apagado y exige el objeto', () => {
    expect(parse('cancela el apagado')).toEqual({ kind: 'cancelPowerOff' });
    expect(parse('cancelar el apagado del equipo')).toEqual({ kind: 'cancelPowerOff' });
    // «cancela» solo no es una orden: Milo no tiene un deshacer genérico.
    expect(parse('cancela')).toEqual({ kind: 'missing-target', verb: 'cancel' });
  });

  it('se queda con el nivel cuando se dice qué se cierra', () => {
    // Sin esta pista, quien busca baja al nivel más fino que encaje y podría
    // cerrar la ventana entera cuando se pidió una pestaña.
    expect(parse('cierra la pestaña de jira')).toEqual({
      kind: 'close',
      target: 'jira',
      level: 'tab',
    });
    expect(parse('cierra la ventana de spotify')).toEqual({
      kind: 'close',
      target: 'spotify',
      level: 'window',
    });
    expect(parse('cierra la pestaña')).toEqual({ kind: 'missing-target', verb: 'close' });
  });

  it('reconoce los verbos de reproducción como acciones de medios', () => {
    expect(parse('pausa la musica')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('pausalo')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('reanuda')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('continua la cancion')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('siguiente cancion')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('sigue')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('vuelve a la anterior')).toEqual({ kind: 'media', command: 'previous' });
    expect(parse('anterior')).toEqual({ kind: 'media', command: 'previous' });
    // El dictado mete el artículo delante del verbo (medido el 2026-12-14).
    expect(parse('el siguiente')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('la siguiente canción')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('el anterior')).toEqual({ kind: 'media', command: 'previous' });
  });

  it('entiende «qué suena» como una pregunta, no como un verbo', () => {
    expect(parse('que suena')).toEqual({ kind: 'nowPlaying' });
    expect(parse('¿qué está sonando?')).toEqual({ kind: 'nowPlaying' });
    expect(parse('que cancion es esta')).toEqual({ kind: 'nowPlaying' });
    expect(parse('que musica suena')).toEqual({ kind: 'nowPlaying' });
  });

  it('entiende las formas que el registro midió el 2026-12-04', () => {
    // Cada frase de aquí se dijo de verdad y se contestó «No te entendí».
    expect(parse('coloca la cancion')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('pon musica')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('ponme musica')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('dale play a la cancion')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('reproduce')).toEqual({ kind: 'media', command: 'play' });
    expect(parse('para la cancion')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('deten la cancion')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('frena la musica')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('pasa de cancion')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('cambia la cancion')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('retrocede')).toEqual({ kind: 'media', command: 'previous' });
    expect(parse('regresa')).toEqual({ kind: 'media', command: 'previous' });
    expect(parse('atras')).toEqual({ kind: 'media', command: 'previous' });
  });

  it('«pon» con un destino conocido abre, no reproduce', () => {
    // «Pon música» y «pon YouTube» empiezan igual. Si no se separan, «pon
    // Spotify» reanudaría una canción que nadie nombró.
    expect(parse('pon youtube')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });
    expect(parse('coloca spotify')).toEqual({
      kind: 'action',
      action: { kind: 'openApp', path: 'C:\\Program Files\\Spotify\\Spotify.exe' },
    });
    expect(parse('pon la cancion')).toEqual({ kind: 'media', command: 'play' });
  });

  it('se queda con a quién se nombró, y con el objeto obvio del verbo', () => {
    // «Reanuda Spotify» ya dice a quién; preguntarlo sería no escuchar.
    expect(parse('reanuda spotify')).toEqual({
      kind: 'media',
      command: 'play',
      target: 'spotify',
    });
    // «Canción», «música» o «la anterior» son el objeto del verbo, no una app.
    expect(parse('pausa la canción')).toEqual({ kind: 'media', command: 'pause' });
    expect(parse('siguiente canción')).toEqual({ kind: 'media', command: 'next' });
    expect(parse('vuelve a la anterior')).toEqual({ kind: 'media', command: 'previous' });
    expect(parse('dale play a la canción')).toEqual({ kind: 'media', command: 'play' });
  });

  it('entiende «qué suena» aunque el dictado se coma el «qué»', () => {
    // Medido el 2026-12-04: «¿Qué suena?» llegó dos veces como «Suena?» y se
    // contestó «No te entendí» a una frase perfectamente clara.
    expect(parse('suena')).toEqual({ kind: 'nowPlaying' });
    expect(parse('Suena?')).toEqual({ kind: 'nowPlaying' });
    expect(parse('sonando')).toEqual({ kind: 'nowPlaying' });
  });

  it('no confunde una orden de abrir con una pregunta de lo que suena', () => {
    expect(parse('abre youtube')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });
    expect(parse('abre la cancion')).toEqual({
      kind: 'unknown-target',
      verb: 'open',
      target: 'cancion',
    });
  });

  it('tolera la letra que el dictado cambia en el verbo', () => {
    // Con seseo, "cierra" y "sierra" suenan igual y el proveedor escribe la
    // segunda: sin esta tolerancia, el verbo nunca se reconoce en esas voces.
    expect(parse('sierra spotify')).toEqual({ kind: 'close', target: 'spotify' });
    expect(parse('habre youtube')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });
    expect(parse('abreme youtube')).toEqual({
      kind: 'action',
      action: { kind: 'openUrl', url: 'https://youtube.com' },
    });
  });

  it('no tolera dos letras ni se queda con el primer candidato', () => {
    // A dos ediciones ya no es un error de dictado, es otra palabra.
    expect(parse('abrios youtube')).toEqual({ kind: 'unknown-verb' });
    expect(parse('apgx el ordenador')).toEqual({ kind: 'unknown-verb' });
  });

  it('no inventa una orden cuando la frase no manda nada', () => {
    // «Ponme música» salió de esta lista el 2026-12-04: el registro demostró que
    // se dice como orden de verdad, no como charla.
    for (const phrase of ['hola milo', 'qué hora es', '']) {
      expect(parse(phrase)).toEqual({ kind: 'unknown-verb' });
    }
  });

  it('no abre nada por una palabra suelta que suena a verbo', () => {
    // "a" y "abrir" son cosas distintas: el verbo tiene que ser la primera palabra.
    expect(parse('youtube abre')).toEqual({ kind: 'unknown-verb' });
  });
});

describe('nearestName', () => {
  /**
   * El caso medido en la ventana real: «abre warcraft» decía «no conozco
   * warcraft» aunque la palabra está dentro de «world of warcraft».
   */
  const wide: DestinationMap = {
    'world of warcraft': { kind: 'app', path: 'C:\\Juegos\\World of Warcraft.lnk' },
  };

  it('reconoce una palabra entera que está dentro del nombre', () => {
    expect(nearestName('warcraft', wide)).toBe('world of warcraft');
  });

  it('reconoce un trozo de nombre que son varias palabras seguidas', () => {
    expect(nearestName('world of', wide)).toBe('world of warcraft');
  });

  it('no acepta media palabra: «craft» no es una palabra del nombre', () => {
    expect(nearestName('craft', wide)).toBeUndefined();
  });

  it('no acepta palabras de menos de tres letras, que están en medio menú', () => {
    expect(nearestName('of', wide)).toBeUndefined();
  });

  it('calla cuando la palabra encaja con dos nombres distintos', () => {
    // Dos respuestas posibles no son una pista: quien decide es la lista.
    expect(
      nearestName('warcraft', {
        ...wide,
        'world of warcraft public test': { kind: 'app', path: 'C:\\Juegos\\Ptr.lnk' },
      }),
    ).toBeUndefined();
  });

  it('no convierte la contención en una orden: el ejecutor sigue siendo estricto', () => {
    // «warcraft» se ofrece como pregunta, no se abre. El día que esto devuelva
    // una acción, un nombre parcial abrirá el programa equivocado sin preguntar.
    expect(parseCommand('abre warcraft', wide)).toEqual({
      kind: 'unknown-target',
      verb: 'open',
      target: 'warcraft',
      suggestion: 'world of warcraft',
    });
  });
});

describe('nameScore y los números', () => {
  it('trata la cifra, la palabra y el romano como el mismo número', () => {
    // Steam escribe el romano, el dictado dice la palabra y el STT devuelve la
    // cifra: las tres son el mismo número y no pueden ser tres nombres distintos.
    expect(nameScore('aion dos', 'aion 2')).toBe(0);
    expect(nameScore('aion 2', 'aion dos')).toBe(0);
    expect(nameScore('age of empires dos', 'age of empires ii')).toBe(0);
  });

  it('encuentra el nombre completo cuando el dictado dice el número con palabra', () => {
    expect(nameScore('age of empires dos', 'age of empires ii definitive edition')).toBe(1);
  });

  it('no toca los nombres que no llevan número', () => {
    expect(nameScore('counter', 'counter-strike')).toBe(1);
    expect(nameScore('warcraft', 'world of warcraft')).toBe(2);
    expect(nameScore('spotify', 'steam')).toBeUndefined();
  });
});

describe('matchesLabel', () => {
  it('reconoce la fila por el nombre de la app, la canción o el artista', () => {
    expect(matchesLabel('spotify', 'Believe — Trivecta (Spotify)')).toBe(true);
    expect(matchesLabel('believe', 'Believe — Trivecta (Spotify)')).toBe(true);
    expect(matchesLabel('whatsapp', '(1) WhatsApp (Firefox)')).toBe(true);
  });

  it('no estira el parecido hasta inventar', () => {
    expect(matchesLabel('netflix', 'Believe — Trivecta (Spotify)')).toBe(false);
    expect(matchesLabel('', 'Believe — Trivecta (Spotify)')).toBe(false);
  });
});

describe('nameScore y las palabras que casi son', () => {
  it('encuentra el nombre cuando una palabra va en singular', () => {
    // Medido: «abre age of empire 2» no encontraba «Age of Empires II» y
    // respondía que no lo conoce. Una letra costaba el juego entero.
    expect(nameScore('age of empire 2', 'age of empires ii definitive edition')).toBe(2);
  });

  it('deja que el nombre corto siga siendo un prefijo', () => {
    // No es tolerancia, es el escalón 1 de siempre: quien dice el nombre a medias
    // ya tenía su pista.
    expect(nameScore('vampire survivor', 'vampire survivors')).toBe(1);
  });

  it('encuentra el nombre cuando el dictado se queda con el final de la palabra', () => {
    // Medido: «abre unbound» llega como «abre un bound», el artículo se lleva el
    // «un» y queda «bound». El final de una palabra también es la palabra.
    expect(nameScore('bound', 'need for speed unbound')).toBe(2);
  });

  it('no ofrece media palabra suelta', () => {
    expect(nameScore('craft', 'world of warcraft')).toBeUndefined();
  });

  it('encuentra el nombre cuando el dictado lo escribe como suena', () => {
    // Medido: «age of mitology retalt» no encontraba «Age of Mythology: Retold».
    // No son erratas de tecleo, es fonética española sobre un nombre inglés.
    expect(nameScore('age of mitology retalt', 'age of mythology retold')).toBe(2);
  });

  it('no sugiere un nombre por estar a tres ediciones de una palabra corta', () => {
    // Medido: «abre aion» preguntaba «¿Era steam?», porque «aion» está a tres
    // ediciones de «stin». Con cuatro letras, tres ediciones es casi cualquier
    // cosa; la tolerancia escala con la longitud de lo dictado.
    expect(nameScore('aion', 'stin')).toBeUndefined();
    expect(nameScore('baul', 'gmail')).toBeUndefined();
  });

  it('sigue tolerando lo que toleraba en nombres largos', () => {
    // Con una sola palabra, la contención se reduce a «las palabras se parecen»,
    // y por eso sale 2 y no 4: el escalón que gana es el de antes.
    expect(nameScore('sputify', 'spotify')).toBe(2);
    expect(nameScore('age of mitology retalt', 'age of mythology retold')).toBe(2);
  });
});
