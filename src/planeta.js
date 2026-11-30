// ---------------------------------------------------------------------------
// planeta.js — Superficie del planeta: mundo de cubos procedural e infinito.
//
// Terreno:
//   - Mapa de alturas por ruido (continentes, montañas en cresta, lagos),
//     cuantizado a cubos de CFG.planeta.bloque metros.
//   - Se divide en "trozos" (chunks) de 32 x 32 columnas. Hay un POOL fijo de
//     trozos alrededor del jugador: cuando uno queda atrás se recicla para el
//     terreno que aparece delante. Tras la carga inicial no se reserva memoria.
//   - Cada trozo es UNA malla (1 draw call) con todo dentro: suelo, paredes de
//     los escalones, árboles, cactus y rocas. La luz va "horneada" en el color
//     por vértice (sombreado por cara + oclusión en las esquinas), así que el
//     material es el más barato posible: sin luces, solo color y niebla.
//   - Posiciones en Int16, colores en Uint8 y UV en Uint16: 13 bytes por vértice.
//   - Una textura de 16 x 16 píxeles de ruido, sin filtrar, multiplica el
//     color de cada cara: cada cubo se ve "pixelado", como en los juegos de bloques.
//
// Destrucción: los disparos excavan el terreno (se guarda cuánto ha bajado
// cada columna y se reconstruye el trozo afectado) y arrancan árboles y casas.
//
// Además: cielo con sol y el anillo del planeta visto desde el suelo, nubes
// de cubos y torretas de defensa repartidas por el terreno.
//
// Cada visita usa una semilla distinta: nunca se vuela dos veces el mismo mundo.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';
import { caja, fusionar } from './geom.js';
import { BANDO_ENEMIGO } from './weapons.js';
import { DIR_SOL } from './effects.js';

const P = CFG.planeta;
const T = P.torretas;

const B = P.bloque; // metros por cubo
const N = 32; // columnas por lado de trozo
const LADO = N * B; // metros por lado de trozo
const SUB = 16; // subunidades por cubo (resolución de la malla: B/16 metros)
const ESCALA = B / SUB;
const R = P.radioChunks;
const DIAMETRO = 2 * R + 1;
const BORDE = N + 2; // el mapa de alturas de cada trozo lleva 1 columna de margen
const MAX_QUADS = 8000; // caras por trozo (4 vértices cada una; < 65536 para índices de 16 bits)
const AGUA_Y = -4; // superficie del agua, en subunidades (2 m bajo la orilla)
const MIN_ALTURA = -6; // fondo máximo del mar, en cubos

// Sombreado por cara, coherente con la dirección del sol (viene de +X, +Z).
const S_X1 = 0.9;
const S_X0 = 0.58;
const S_Z1 = 0.76;
const S_Z0 = 0.64;
const S_BASE = 0.8; // las paredes se oscurecen hacia abajo

// Biomas.
const AGUA = 0;
const ARENA = 1;
const PRADO = 2;
const BOSQUE = 3;
const SABANA = 4;
const DESIERTO = 5;
const ROCA = 6;
const NIEVE = 7;
const TUNDRA = 8;

// Aspecto de cada visita: color del cielo y de la vegetación.
const TEMAS = [
  { alto: 0x2c6ad2, horizonte: 0xa9d0f2, prado: 0x6cbf3c, bosque: 0x3f8f2e, hoja: 0x2f7d27, hoja2: 0x4f9a34 },
  { alto: 0x3a5fb8, horizonte: 0xf2cfa6, prado: 0xa9b83c, bosque: 0x8a8f2a, hoja: 0xc8641e, hoja2: 0xd9a326 },
  { alto: 0x3b2f8f, horizonte: 0xdcaee2, prado: 0x3fb89a, bosque: 0x2a8f86, hoja: 0xb23a8a, hoja2: 0x7a4fd0 },
];

const _c = new THREE.Color();
/** Color sRGB -> terna lineal 0..255 (lo que se guarda en los vértices). */
function lin(hex) {
  _c.set(hex);
  return [_c.r * 255, _c.g * 255, _c.b * 255];
}

// Paleta fija (la vegetación la pone el tema).
const C_ARENA = lin(0xe3d28a);
const C_ARENISCA = lin(0xc9b274);
const C_TIERRA = lin(0x7a5a36);
const C_PIEDRA = lin(0x74767b);
const C_ROCA = lin(0x8d8f94);
const C_ROCA_ROJA = lin(0xb0623c);
const C_NIEVE = lin(0xf4f7fb);
const C_SABANA = lin(0xb9b24a);
const C_AGUA = lin(0x44aadc);
const C_AGUA_HONDA = lin(0x1c58a8);
const C_TRONCO = lin(0x6b4a2b);
const C_CACTUS = lin(0x4f9a3a);
const C_PINO = lin(0x1f5a2c);
const C_FLORES = [lin(0xe8d44a), lin(0xd9534a), lin(0xf2f2ea), lin(0xb07ad8)];
const C_HIELO = lin(0xcfe6f5);
const C_NENUFAR = lin(0x4f9d4a);
const C_ABEDUL = lin(0xdcdccf);
const C_PALMA = lin(0x8a6a3a);
const C_HOJA_PALMA = lin(0x3f9a3a);
const C_SETA = lin(0xc8372d);
const C_BLANCO = lin(0xf0ece2);
const C_TABLAS = lin(0xb08a55);
const C_MURO = lin(0xa3a39c);
const C_TEJA = lin(0x9c3f2c);
const C_TEJA2 = lin(0x4f5f86);
const C_PUERTA = lin(0x4a3220);
const C_VENTANA = lin(0xffe9a0);
const C_TRIGO = lin(0xd9bf4e);
const C_SURCO = lin(0x6a4a2c);
const C_CARBON = lin(0x26272a);
const C_ORO = lin(0xe8c23a);
const C_GEMA = lin(0x4fe0d8);
const C_QUEMADO = lin(0x4a4038);
const C_MATORRAL = lin(0x8a7a4a);
const C_SILLAR = lin(0xa9a69b); // piedra clara de las murallas
const C_SILLAR2 = lin(0x8e8b82);
const C_ADOQUIN = lin(0x8a8378);
const C_LOSA = lin(0x4f5258);
const C_SAETERA = lin(0x17181b);
const C_PENDON = lin(0xb3202a);
const C_MARMOL = lin(0xd8d4c8); // la torre del homenaje, más clara que las murallas
const C_MUSGO = lin(0x5f7a4a);
const C_FUEGO = lin(0xffa030);
const C_PENDON2 = lin(0x2a4fa8);
let C_PRADO = lin(0x6cbf3c);
let C_BOSQUE = lin(0x3f8f2e);
let C_HOJA = lin(0x2f7d27);
let C_HOJA2 = lin(0x4f9a34);

// === Ruido ==================================================================

let SEMILLA = 1;

function hash(ix, iz, s) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Ruido de valor 2D con interpolación quíntica (sin rejilla visible). */
function ruido(x, z, s) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash(x0, z0, s);
  const b = hash(x0 + 1, z0, s);
  const c = hash(x0, z0 + 1, s);
  const d = hash(x0 + 1, z0 + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Suma de octavas; cada una gira el dominio para que no se alineen. */
function fbm(x, z, octavas, s) {
  let suma = 0;
  let amp = 0.5;
  let norma = 0;
  for (let o = 0; o < octavas; o++) {
    suma += amp * ruido(x, z, s + o * 17);
    norma += amp;
    amp *= 0.5;
    const nx = x * 1.6 - z * 1.2;
    z = x * 1.2 + z * 1.6;
    x = nx;
  }
  return suma / norma;
}

function suave(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Altura del terreno en metros (sin cuantizar) en un punto del mundo. */
function alturaMetros(x, z) {
  const s = SEMILLA;
  const continente = fbm(x / 1500, z / 1500, 3, s);
  const detalle = fbm(x / 190, z / 190, 3, s + 7);
  let h = (continente - 0.43) * 170 + (detalle - 0.5) * 44;

  // Cordilleras: una máscara amplia decide dónde hay y el ruido "en cresta" las afila.
  const mascara = suave(0.5, 0.7, fbm(x / 2400, z / 2400, 2, s + 13));
  if (mascara > 0) {
    const cresta = 1 - Math.abs(2 * fbm(x / 620, z / 620, 4, s + 21) - 1);
    h += mascara * (cresta * cresta * 340 + 36);
  }

  // Lagos de interior: hoyos redondeados en las tierras bajas.
  const lago = fbm(x / 330, z / 330, 2, s + 31);
  if (lago > 0.64) h -= (lago - 0.64) * 260 * (1 - mascara);

  // Ríos: la línea donde un ruido amplio cruza su valor medio serpentea por
  // el mapa; ahí se hunde el terreno hasta el agua (solo en tierras bajas).
  if (h > -8 && h < 95) {
    const r = Math.abs(fbm(x / 1100, z / 1100, 3, s + 37) - 0.5);
    if (r < 0.03) {
      const f = suave(0.007, 0.03, r);
      const hondo = h > 60 ? (h - 60) * 0.9 : 0; // en las colinas el río se queda en cañón seco
      h = (hondo - 12) * (1 - f) + h * f;
    }
  }
  return h;
}

const clave = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
const claveCol = (ix, iz) => (ix + 1048576) * 2097152 + (iz + 1048576);

/** Columnas excavadas por los disparos: claveCol -> cubos que ha bajado (negativo). */
const EXCAVADO = new Map();
/** Columnas cuyo objeto (árbol, casa...) ha sido destruido. */
const TALADO = new Set();

// --- Castillo ---------------------------------------------------------------
// La fortaleza forma parte del mapa de alturas: sus muros SON terreno. Así
// se dibuja con la misma malla, bloquea la nave y los disparos, y se puede
// derribar a cañonazos como cualquier otro cubo.
//
// Planta (en columnas, desde el centro; Chebyshev = max(|dx|, |dz|)):
//    0..1   aguja central: el NÚCLEO corona la torre más alta
//    2..5   torre del homenaje, escalonada: corona con pináculos y terraza alta
//    6..8   terraza baja con parapeto y cuatro torreones con tejado
//    9..14  patio de armas: escalinata, casas, pozo, mercado
//   15..16  muralla interior almenada, con torres artilladas y puerta (al sur)
//   17..23  liza: campamento, huertos, arboleda y la avenida de estandartes
//   24..25  muralla exterior, con bastiones y puerta
//   28..30  foso de agua, con un puente frente a la puerta
//   31..42  explanada: el terreno se allana y se funde con el natural
const CAST = { activo: false, x: 0, z: 0, base: 2 };
const CAST_MURO = 27; // hasta aquí hay estructura
const FOSO_0 = 28;
const FOSO_1 = 30;
const CAST_LLANO = 33;
const CAST_MEZCLA = 9;
const ALTO_PEDESTAL = 14;

/** Posición de las torretas del castillo: [dx, dz] de la columna que las sostiene. */
const TORRES_CAST = [
  [-16, -16], [16, -16], [-16, 16], [16, 16], // esquinas
  [0, -16], [-16, 0], [16, 0], // centros de los lienzos norte, oeste y este
  [-3, 16], [3, 16], // torres de la puerta
];
/** Casas del patio: esquina [dx, dz] de cada una (ocupan 2 x 2 columnas). */
const CASAS_CAST = [
  [-13, -13], [-13, -7], [-13, 2], [11, -13], [11, -6], [11, 3], [-6, -13], [3, -13], [-8, 11], [6, 11],
];

/** Altura en cubos, sobre el suelo del castillo, de la estructura en (dx, dz). */
function estructura(dx, dz) {
  const ax = Math.abs(dx);
  const az = Math.abs(dz);
  const m = Math.max(ax, az);
  const almena = ((dx + dz) & 1) === 0 ? 1 : 0;

  // --- Torre del homenaje ---
  if (m <= 8) {
    if (m <= 1) return ALTO_PEDESTAL; // aguja del núcleo
    if (m === 2) return 12; // corona (los pináculos son adorno)
    if (Math.abs(ax - 7) <= 1 && Math.abs(az - 7) <= 1) return 11; // torreones
    if (m <= 4) return 9; // terraza alta
    if (m === 5) return 10 + almena; // su parapeto
    if (m <= 7) return 5; // terraza baja
    return dz > 0 && ax <= 1 ? 5 : 6 + almena; // parapeto, abierto donde llega la escalinata
  }

  // --- Recinto interior ---
  if (m <= 18) {
    const ex = Math.abs(ax - 16);
    const ez = Math.abs(az - 16);
    if (ex <= 2 && ez <= 2) return 11 + (ex === 2 || ez === 2 ? almena : 0); // torres de esquina
    if (ax <= 2 && Math.abs(dz + 16) <= 2) return 9 + (ax === 2 || Math.abs(dz + 16) === 2 ? almena : 0); // torre norte
    if (az <= 2 && ex <= 2) return 9 + (az === 2 || ex === 2 ? almena : 0); // torres este y oeste
    if (ax >= 2 && ax <= 4 && Math.abs(dz - 16) <= 2) return 10 + (ax !== 3 || dz !== 16 ? almena : 0); // puerta
    if (m <= 14) return dz >= 9 && dz <= 12 && ax <= 1 ? 13 - dz : 0; // patio, con la escalinata al homenaje
    if (m <= 16) {
      if (dz > 0 && ax <= 1) return 0; // hueco de la puerta
      return m === 15 ? 6 : 7 + almena; // adarve y parapeto
    }
    return 0;
  }

  // --- Recinto exterior ---
  const fx = Math.abs(ax - 25);
  const fz = Math.abs(az - 25);
  if (fx <= 2 && fz <= 2) return 7 + (fx === 2 || fz === 2 ? almena : 0); // bastiones de esquina
  if (ax <= 1 && Math.abs(dz + 25) <= 1) return 6 + (ax === 0 && dz === -25 ? 0 : almena); // bastión norte
  if (az <= 1 && fx <= 1) return 6 + (az === 0 && ax === 25 ? 0 : almena); // bastiones este y oeste
  if (Math.abs(ax - 12) <= 1 && fz <= 1) return 5 + (ax === 12 && az === 25 ? 0 : almena); // cubos intermedios
  if (Math.abs(az - 12) <= 1 && fx <= 1) return 5 + (az === 12 && ax === 25 ? 0 : almena);
  if (ax >= 2 && ax <= 4 && Math.abs(dz - 25) <= 1) return 7 + (ax !== 3 || dz !== 25 ? almena : 0); // puerta exterior
  if (m === 24 || m === 25) {
    if (dz > 0 && ax <= 1) return 0;
    return m === 24 ? 3 : 4 + almena;
  }
  return 0; // liza
}

/** 1 = esquina de una casa del patio, 2 = columna ocupada por una, 0 = libre. */
function casaDelPatio(dx, dz) {
  for (let n = 0; n < CASAS_CAST.length; n++) {
    const ox = dx - CASAS_CAST[n][0];
    const oz = dz - CASAS_CAST[n][1];
    if (ox === 0 && oz === 0) return 1;
    if (ox >= 0 && ox <= 1 && oz >= 0 && oz <= 1) return 2;
  }
  return 0;
}

/** Altura natural en cubos de la columna (ix, iz). Negativa = bajo el agua. */
function alturaNatural(ix, iz) {
  let h = Math.floor(alturaMetros((ix + 0.5) * B, (iz + 0.5) * B) / B);
  if (h < MIN_ALTURA) h = MIN_ALTURA;
  if (!CAST.activo) return h;

  const dx = ix - CAST.x;
  const dz = iz - CAST.z;
  const m = Math.max(Math.abs(dx), Math.abs(dz));
  if (m > CAST_LLANO + CAST_MEZCLA) return h;
  if (m <= CAST_MURO) return CAST.base + estructura(dx, dz);
  if (m >= FOSO_0 && m <= FOSO_1) return dz > 0 && Math.abs(dx) <= 1 ? CAST.base : -2; // foso, con su puente
  if (m <= CAST_LLANO) return CAST.base;
  // Explanada: del suelo del castillo al terreno natural, poco a poco.
  return Math.round(CAST.base + (h - CAST.base) * ((m - CAST_LLANO) / CAST_MEZCLA));
}

/** Altura actual: la natural menos lo excavado (nunca por debajo de la orilla). */
function alturaBloque(ix, iz) {
  const h = alturaNatural(ix, iz);
  if (EXCAVADO.size === 0 || h <= 0) return h;
  const d = EXCAVADO.get(claveCol(ix, iz));
  return d === undefined ? h : Math.max(0, h + d);
}

// === Emisión de caras (escribe en los buffers del trozo en construcción) ====

let _pos = null; // Int16Array del trozo actual
let _col = null; // Uint8ClampedArray del trozo actual
let _uv = null; // Uint16Array del trozo actual
let _n = 0; // caras emitidas

/** Cara de 4 vértices (a, b, c, d en sentido antihorario) con un brillo por vértice. */
function cara(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, rgb, sa, sb, sc, sd) {
  if (_n >= MAX_QUADS) return;
  const o = _n * 12;
  _pos[o] = ax; _pos[o + 1] = ay; _pos[o + 2] = az;
  _pos[o + 3] = bx; _pos[o + 4] = by; _pos[o + 5] = bz;
  _pos[o + 6] = cx; _pos[o + 7] = cy; _pos[o + 8] = cz;
  _pos[o + 9] = dx; _pos[o + 10] = dy; _pos[o + 11] = dz;
  const r = rgb[0], g = rgb[1], b = rgb[2];
  _col[o] = r * sa; _col[o + 1] = g * sa; _col[o + 2] = b * sa;
  _col[o + 3] = r * sb; _col[o + 4] = g * sb; _col[o + 5] = b * sb;
  _col[o + 6] = r * sc; _col[o + 7] = g * sc; _col[o + 8] = b * sc;
  _col[o + 9] = r * sd; _col[o + 10] = g * sd; _col[o + 11] = b * sd;
  // UV en subunidades (la textura se repite cada cubo): las caras son
  // rectángulos alineados con los ejes, así que basta la longitud de dos lados.
  const du = Math.abs(bx - ax) + Math.abs(by - ay) + Math.abs(bz - az);
  const dv = Math.abs(dx - ax) + Math.abs(dy - ay) + Math.abs(dz - az);
  const u = _n * 8;
  _uv[u] = 0; _uv[u + 1] = 0;
  _uv[u + 2] = du; _uv[u + 3] = 0;
  _uv[u + 4] = du; _uv[u + 5] = dv;
  _uv[u + 6] = 0; _uv[u + 7] = dv;
  _n++;
}

// Paredes verticales: los dos primeros vértices son los de abajo.
function paredX1(x, y0, y1, z0, z1, rgb, s) {
  cara(x, y0, z1, x, y0, z0, x, y1, z0, x, y1, z1, rgb, s * S_X1 * S_BASE, s * S_X1 * S_BASE, s * S_X1, s * S_X1);
}
function paredX0(x, y0, y1, z0, z1, rgb, s) {
  cara(x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0, rgb, s * S_X0 * S_BASE, s * S_X0 * S_BASE, s * S_X0, s * S_X0);
}
function paredZ1(z, y0, y1, x0, x1, rgb, s) {
  cara(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, rgb, s * S_Z1 * S_BASE, s * S_Z1 * S_BASE, s * S_Z1, s * S_Z1);
}
function paredZ0(z, y0, y1, x0, x1, rgb, s) {
  cara(x1, y0, z, x0, y0, z, x0, y1, z, x1, y1, z, rgb, s * S_Z0 * S_BASE, s * S_Z0 * S_BASE, s * S_Z0, s * S_Z0);
}
function techo(x0, x1, y, z0, z1, rgb, s) {
  cara(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0, rgb, s, s, s, s);
}

function pared(lado, x0, x1, z0, z1, yb, ya, rgb, s) {
  if (lado === 0) paredX1(x1, yb, ya, z0, z1, rgb, s);
  else if (lado === 1) paredX0(x0, yb, ya, z0, z1, rgb, s);
  else if (lado === 2) paredZ1(z1, yb, ya, x0, x1, rgb, s);
  else paredZ0(z0, yb, ya, x0, x1, rgb, s);
}

/** Cubo sin cara inferior (árboles, rocas...). */
function cubo(x0, y0, z0, x1, y1, z1, rgb, s, conTecho = true) {
  paredX1(x1, y0, y1, z0, z1, rgb, s);
  paredX0(x0, y0, y1, z0, z1, rgb, s);
  paredZ1(z1, y0, y1, x0, x1, rgb, s);
  paredZ0(z0, y0, y1, x0, x1, rgb, s);
  if (conTecho) techo(x0, x1, y1, z0, z1, rgb, s);
}

function roble(x, y, z, a, b) {
  const alto = 26 + Math.floor(a * 18);
  const hoja = b > 0.5 ? C_HOJA : C_HOJA2;
  const s = 0.86 + b * 0.28;
  cubo(x - 3, y, z - 3, x + 3, y + alto, z + 3, C_TRONCO, 1, false);
  const r = 11 + Math.floor(a * 4);
  cubo(x - r, y + alto - 8, z - r, x + r, y + alto + 10, z + r, hoja, s);
  cubo(x - r + 5, y + alto + 10, z - r + 5, x + r - 5, y + alto + 18, z + r - 5, hoja, s * 1.08);
  return alto + 18;
}

function abedul(x, y, z, a, b) {
  const alto = 30 + Math.floor(a * 12);
  const s = 1.05 + b * 0.25;
  cubo(x - 2, y, z - 2, x + 2, y + alto, z + 2, C_ABEDUL, 1, false);
  cubo(x - 2, y + 9, z - 2, x + 2, y + 11, z + 2, C_CARBON, 1.6, false); // marcas oscuras del tronco
  cubo(x - 2, y + 19, z - 2, x + 2, y + 21, z + 2, C_CARBON, 1.6, false);
  cubo(x - 8, y + alto - 10, z - 8, x + 8, y + alto + 4, z + 8, C_HOJA2, s);
  cubo(x - 5, y + alto + 4, z - 5, x + 5, y + alto + 10, z + 5, C_HOJA2, s * 1.1);
  return alto + 10;
}

function palmera(x, y, z, a, b) {
  const alto = 30 + Math.floor(a * 10);
  cubo(x - 2, y, z - 2, x + 2, y + alto, z + 2, C_PALMA, 1, false);
  const s = 0.9 + b * 0.25;
  cubo(x - 14, y + alto, z - 3, x + 14, y + alto + 3, z + 3, C_HOJA_PALMA, s);
  cubo(x - 3, y + alto, z - 14, x + 3, y + alto + 3, z + 14, C_HOJA_PALMA, s);
  cubo(x - 5, y + alto + 3, z - 5, x + 5, y + alto + 6, z + 5, C_HOJA_PALMA, s * 1.1);
  return alto + 6;
}

function seta(x, y, z, a, b) {
  const alto = 14 + Math.floor(a * 12);
  cubo(x - 3, y, z - 3, x + 3, y + alto, z + 3, C_BLANCO, 0.95, false);
  cubo(x - 11, y + alto, z - 11, x + 11, y + alto + 6, z + 11, C_SETA, 1);
  cubo(x - 7, y + alto + 6, z - 7, x + 7, y + alto + 10, z + 7, C_SETA, 1.05);
  // Motas blancas
  cubo(x - 9, y + alto + 6, z + 3, x - 6, y + alto + 7, z + 6, C_BLANCO, 1);
  cubo(x + 5, y + alto + 6, z - 8, x + 8, y + alto + 7, z - 5, C_BLANCO, 1);
  cubo(x - 2, y + alto + 10, z - 2, x + 2, y + alto + 11, z + 2, C_BLANCO, 1);
  return alto + 11;
}

/** Mata baja (hierba alta, flores): da textura al suelo visto de cerca. */
function mata(x, y, z, rgb, s) {
  cubo(x - 2, y, z - 2, x + 2, y + 4, z + 2, rgb, s);
  cubo(x + 4, y, z + 3, x + 7, y + 3, z + 6, rgb, s * 0.9);
}

/**
 * Casa de aldea: ocupa 2 x 2 columnas a partir de la esquina (x0, z0).
 * Paredes, tejado a dos aguas en escalones, puerta, ventanas y chimenea.
 */
function casa(x0, y, z0, a, b) {
  const muro = b > 0.5 ? C_TABLAS : C_MURO;
  const teja = a > 0.5 ? C_TEJA : C_TEJA2;
  cubo(x0 + 3, y, z0 + 4, x0 + 29, y + 14, z0 + 28, muro, 1, false);
  cubo(x0 + 1, y + 14, z0 + 2, x0 + 31, y + 18, z0 + 30, teja, 1);
  cubo(x0 + 1, y + 18, z0 + 7, x0 + 31, y + 22, z0 + 25, teja, 1.06);
  cubo(x0 + 1, y + 22, z0 + 12, x0 + 31, y + 26, z0 + 20, teja, 1.12);
  cubo(x0 + 21, y + 18, z0 + 13, x0 + 26, y + 31, z0 + 18, C_PIEDRA, 1.1); // chimenea
  cubo(x0 + 14, y, z0 + 28, x0 + 19, y + 9, z0 + 29, C_PUERTA, 1);
  cubo(x0 + 6, y + 6, z0 + 28, x0 + 11, y + 11, z0 + 29, C_VENTANA, 1.2);
  cubo(x0 + 22, y + 6, z0 + 28, x0 + 27, y + 11, z0 + 29, C_VENTANA, 1.2);
  cubo(x0 + 8, y + 6, z0 + 3, x0 + 13, y + 11, z0 + 4, C_VENTANA, 1.2);
  cubo(x0 + 19, y + 6, z0 + 3, x0 + 24, y + 11, z0 + 4, C_VENTANA, 1.2);
  cubo(x0 + 29, y + 6, z0 + 13, x0 + 30, y + 11, z0 + 19, C_VENTANA, 1.2);
  return 31;
}

function pino(x, y, z, a, b, nevado) {
  const s = 0.9 + b * 0.25;
  const e = 0.85 + a * 0.5; // escala
  cubo(x - 2, y, z - 2, x + 2, y + 14 * e, z + 2, C_TRONCO, 0.9, false);
  let base = y + 10 * e;
  for (let k = 0; k < 4; k++) {
    const r = Math.round((12 - k * 3) * e);
    const alto = Math.round((k === 3 ? 12 : 9) * e);
    cubo(x - r, base, z - r, x + r, base + alto, z + r, nevado && k >= 2 ? C_NIEVE : C_PINO, s);
    base += alto;
  }
  return base - y;
}

function cactus(x, y, z, a, b) {
  const alto = 18 + Math.floor(a * 14);
  cubo(x - 3, y, z - 3, x + 3, y + alto, z + 3, C_CACTUS, 1);
  if (b > 0.35) {
    const lado = b > 0.7 ? 1 : -1;
    const y0 = y + 8 + Math.floor(a * 6);
    cubo(x + lado * 3, y0, z - 2, x + lado * 9, y0 + 4, z + 2, C_CACTUS, 0.95);
    cubo(x + lado * 6, y0 + 4, z - 2, x + lado * 10, y0 + 12, z + 2, C_CACTUS, 0.95);
  }
  return alto;
}

function arbusto(x, y, z, a, b) {
  const r = 3 + Math.floor(a * 3);
  cubo(x - r, y, z - r, x + r, y + r + 1, z + r, b > 0.5 ? C_HOJA : C_HOJA2, 0.8 + b * 0.25);
  return r + 1;
}

/** Mástil con pendón, para lo alto de las torres. */
function bandera(x, y, z) {
  cubo(x - 1, y, z - 1, x + 1, y + 44, z + 1, C_TRONCO, 1);
  cubo(x + 1, y + 30, z - 1, x + 15, y + 42, z + 1, C_PENDON, 1.1);
  cubo(x + 15, y + 33, z - 1, x + 20, y + 39, z + 1, C_PENDON, 1);
}

/** Cara horizontal que mira hacia abajo (el intradós de un dintel). */
function suelo(x0, x1, y, z0, z1, rgb, s) {
  cara(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1, rgb, s, s, s, s);
}

/** Banda pegada por fuera a una pared, entre `a` y `b` a lo ancho (0..16): cornisas, vidrieras, pendones. */
function franja(lado, x0, x1, z0, z1, y0, y1, a, b, rgb, s) {
  if (lado === 0) paredX1(x1 + 1, y0, y1, z0 + a, z0 + b, rgb, s);
  else if (lado === 1) paredX0(x0 - 1, y0, y1, z0 + a, z0 + b, rgb, s);
  else if (lado === 2) paredZ1(z1 + 1, y0, y1, x0 + a, x0 + b, rgb, s);
  else paredZ0(z0 - 1, y0, y1, x0 + a, x0 + b, rgb, s);
}

// --- Adornos del castillo (todos devuelven su altura en subunidades) ---------

/** Tejado cónico por escalones, con alero, aguja dorada y banderín. `r` = semiancho de la base. */
function tejado(x, y, z, r, teja, pendon) {
  cubo(x - r - 2, y, z - r - 2, x + r + 2, y + 3, z + r + 2, C_TRONCO, 0.85);
  let yy = y + 3;
  const paso = r > 28 ? 6 : 5;
  for (let a = r; a > 2; a -= paso) {
    cubo(x - a, yy, z - a, x + a, yy + 7, z + a, teja, 0.88 + 0.3 * (1 - a / r));
    yy += 7;
  }
  cubo(x - 1, yy, z - 1, x + 1, yy + 16, z + 1, C_ORO, 1.2);
  cubo(x + 1, yy + 7, z - 1, x + 14, yy + 15, z + 1, pendon, 1.1);
  cubo(x + 14, yy + 9, z - 1, x + 19, yy + 13, z + 1, pendon, 1);
  return yy + 16 - y;
}

function pinaculo(x, y, z) {
  cubo(x - 4, y, z - 4, x + 4, y + 16, z + 4, C_MARMOL, 1, false);
  cubo(x - 5, y + 16, z - 5, x + 5, y + 19, z + 5, C_ORO, 1.1);
  cubo(x - 3, y + 19, z - 3, x + 3, y + 30, z + 3, C_MARMOL, 1.08, false);
  cubo(x - 1, y + 30, z - 1, x + 1, y + 42, z + 1, C_ORO, 1.3);
  return 42;
}

function brasero(x, y, z) {
  cubo(x - 1, y, z - 1, x + 1, y + 9, z + 1, C_CARBON, 1.2, false);
  cubo(x - 3, y + 9, z - 3, x + 3, y + 11, z + 3, C_CARBON, 1.5);
  cubo(x - 2, y + 11, z - 2, x + 2, y + 15, z + 2, C_FUEGO, 1.7);
  cubo(x - 1, y + 15, z - 1, x + 1, y + 19, z + 1, C_VENTANA, 1.7);
  return 19;
}

function estandarte(x, y, z, rgb) {
  cubo(x - 1, y, z - 1, x + 1, y + 44, z + 1, C_TRONCO, 1, false);
  cubo(x - 2, y + 44, z - 2, x + 2, y + 47, z + 2, C_ORO, 1.2);
  cubo(x - 6, y + 40, z - 1, x + 6, y + 42, z + 1, C_TRONCO, 1.1); // travesaño
  cubo(x - 5, y + 18, z, x + 5, y + 40, z + 1, rgb, 1.1);
  cubo(x - 5, y + 30, z + 1, x + 5, y + 33, z + 2, C_ORO, 1.1); // franja dorada
  cubo(x - 5, y + 14, z, x - 2, y + 18, z + 1, rgb, 1); // cola de golondrina
  cubo(x + 2, y + 14, z, x + 5, y + 18, z + 1, rgb, 1);
  return 47;
}

function tienda(x, y, z, rgb) {
  cubo(x - 10, y, z - 10, x + 10, y + 6, z + 10, C_BLANCO, 0.95, false);
  cubo(x - 11, y + 6, z - 11, x + 11, y + 9, z + 11, rgb, 1);
  cubo(x - 8, y + 9, z - 8, x + 8, y + 13, z + 8, C_BLANCO, 1);
  cubo(x - 5, y + 13, z - 5, x + 5, y + 17, z + 5, rgb, 1.05);
  cubo(x - 2, y + 17, z - 2, x + 2, y + 20, z + 2, C_BLANCO, 1.05);
  cubo(x - 1, y + 20, z - 1, x + 1, y + 28, z + 1, C_TRONCO, 1, false);
  cubo(x + 1, y + 23, z - 1, x + 7, y + 27, z + 1, rgb, 1.1);
  cubo(x - 3, y, z + 10, x + 3, y + 5, z + 11, C_PUERTA, 1);
  return 28;
}

function pozo(x, y, z) {
  cubo(x - 6, y, z - 6, x + 6, y + 5, z + 6, C_PIEDRA, 1.05);
  techo(x - 4, x + 4, y + 6, z - 4, z + 4, C_AGUA_HONDA, 1);
  cubo(x - 6, y + 5, z - 1, x - 4, y + 17, z + 1, C_TRONCO, 1, false);
  cubo(x + 4, y + 5, z - 1, x + 6, y + 17, z + 1, C_TRONCO, 1, false);
  cubo(x - 8, y + 17, z - 6, x + 8, y + 19, z + 6, C_TEJA, 1);
  cubo(x - 8, y + 19, z - 3, x + 8, y + 21, z + 3, C_TEJA, 1.1);
  cubo(x - 1, y + 9, z - 1, x + 1, y + 12, z + 1, C_TABLAS, 1); // cubo colgando
  return 21;
}

function puesto(x, y, z, rgb) {
  cubo(x - 7, y, z - 4, x + 7, y + 5, z + 4, C_TABLAS, 1);
  cubo(x - 5, y + 5, z - 2, x - 1, y + 7, z + 2, C_FLORES[1], 1.1);
  cubo(x + 1, y + 5, z - 2, x + 5, y + 7, z + 2, C_FLORES[0], 1.1);
  for (const sx of [-7, 6]) {
    for (const sz of [-6, 5]) cubo(x + sx, y, z + sz, x + sx + 1, y + 14, z + sz + 1, C_TRONCO, 1, false);
  }
  cubo(x - 8, y + 14, z - 7, x - 3, y + 16, z + 7, rgb, 1.05);
  cubo(x - 3, y + 14, z - 7, x + 3, y + 16, z + 7, C_BLANCO, 1);
  cubo(x + 3, y + 14, z - 7, x + 8, y + 16, z + 7, rgb, 1.05);
  return 16;
}

function barriles(x, y, z) {
  cubo(x - 5, y, z - 4, x - 1, y + 6, z, C_TRONCO, 1.05);
  cubo(x + 1, y, z - 2, x + 5, y + 6, z + 2, C_TRONCO, 0.9);
  cubo(x - 3, y, z + 2, x + 1, y + 5, z + 6, C_TABLAS, 1);
  return 6;
}

function heno(x, y, z) {
  cubo(x - 6, y, z - 5, x + 6, y + 6, z + 5, C_TRIGO, 0.95);
  cubo(x - 4, y + 6, z - 3, x + 4, y + 10, z + 3, C_TRIGO, 1.08);
  return 10;
}

/** Muñeco de entrenamiento con su diana. */
function muneco(x, y, z) {
  cubo(x - 1, y, z - 1, x + 1, y + 12, z + 1, C_TRONCO, 1, false);
  cubo(x - 5, y + 8, z - 1, x + 5, y + 10, z + 1, C_TRONCO, 1.1);
  cubo(x - 2, y + 12, z - 2, x + 2, y + 16, z + 2, C_TRIGO, 1.05);
  cubo(x + 6, y, z - 4, x + 7, y + 10, z + 4, C_BLANCO, 1);
  cubo(x + 5, y + 3, z - 2, x + 6, y + 7, z + 2, C_PENDON, 1.2);
  return 16;
}

function catapulta(x, y, z) {
  cubo(x - 8, y, z - 5, x + 8, y + 3, z + 5, C_TRONCO, 1);
  for (const sx of [-9, 5]) {
    cubo(x + sx, y, z - 7, x + sx + 4, y + 5, z - 5, C_CARBON, 1.3);
    cubo(x + sx, y, z + 5, x + sx + 4, y + 5, z + 7, C_CARBON, 1.3);
  }
  cubo(x - 1, y + 3, z - 5, x + 1, y + 16, z - 3, C_TRONCO, 1.05, false);
  cubo(x - 1, y + 3, z + 3, x + 1, y + 16, z + 5, C_TRONCO, 1.05, false);
  cubo(x - 13, y + 14, z - 1, x + 6, y + 16, z + 1, C_TABLAS, 1.1); // brazo
  cubo(x - 16, y + 13, z - 3, x - 12, y + 17, z + 3, C_CARBON, 1.4); // cuchara
  cubo(x + 4, y + 6, z - 3, x + 9, y + 14, z + 3, C_PIEDRA, 1); // contrapeso
  return 17;
}

function obelisco(x, y, z) {
  cubo(x - 6, y, z - 6, x + 6, y + 6, z + 6, C_SILLAR2, 1);
  cubo(x - 4, y + 6, z - 4, x + 4, y + 10, z + 4, C_SILLAR, 1);
  cubo(x - 3, y + 10, z - 3, x + 3, y + 42, z + 3, C_SILLAR, 1.05, false);
  cubo(x - 4, y + 42, z - 4, x + 4, y + 45, z + 4, C_ORO, 1.2);
  cubo(x - 2, y + 45, z - 2, x + 2, y + 50, z + 2, C_FUEGO, 1.7);
  return 50;
}

function cipres(x, y, z) {
  cubo(x - 1, y, z - 1, x + 1, y + 5, z + 1, C_TRONCO, 1, false);
  cubo(x - 4, y + 5, z - 4, x + 4, y + 20, z + 4, C_PINO, 1, false);
  cubo(x - 3, y + 20, z - 3, x + 3, y + 30, z + 3, C_PINO, 1.1, false);
  cubo(x - 1, y + 30, z - 1, x + 1, y + 37, z + 1, C_PINO, 1.2);
  return 37;
}

/** Dintel de una puerta (de `a` a `b` sobre el suelo) y, si procede, el rastrillo a medio bajar. */
function arcoPuerta(x0, y, z0, a, b, rastrillo, clave) {
  cubo(x0, y + a, z0, x0 + SUB, y + b, z0 + SUB, C_SILLAR, 0.95);
  suelo(x0, x0 + SUB, y + a, z0, z0 + SUB, C_SILLAR2, 0.6);
  if (clave) cubo(x0 + 4, y + a + 2, z0 + SUB, x0 + 12, y + a + 12, z0 + SUB + 1, C_ORO, 1.2); // escudo dorado
  if (rastrillo) {
    for (let i = 0; i < 3; i++) cubo(x0 + 2 + i * 5, y + a - 22, z0 + 7, x0 + 4 + i * 5, y + a, z0 + 9, C_CARBON, 1.4, false);
    cubo(x0, y + a - 12, z0 + 7, x0 + SUB, y + a - 10, z0 + 9, C_CARBON, 1.6);
    cubo(x0, y + a - 22, z0 + 7, x0 + SUB, y + a - 20, z0 + 9, C_CARBON, 1.6);
  }
  return 0; // no cuenta como objeto: el hueco de la puerta queda libre
}

/** Saetera o ventana: un panel de 4 subunidades de ancho pegado por fuera a una pared. */
function panel(lado, x0, x1, z0, z1, y0, y1, rgb, s) {
  const mx = (x0 + x1) >> 1;
  const mz = (z0 + z1) >> 1;
  if (lado === 0) paredX1(x1 + 1, y0, y1, mz - 2, mz + 2, rgb, s);
  else if (lado === 1) paredX0(x0 - 1, y0, y1, mz - 2, mz + 2, rgb, s);
  else if (lado === 2) paredZ1(z1 + 1, y0, y1, mx - 2, mx + 2, rgb, s);
  else paredZ0(z0 - 1, y0, y1, mx - 2, mx + 2, rgb, s);
}

function penasco(x, y, z, a, b, rgb) {
  const r = 4 + Math.floor(a * 5);
  cubo(x - r, y, z - r, x + r, y + r + 2, z + r, rgb, 0.85 + b * 0.2);
  if (b > 0.5) cubo(x + r - 2, y, z - 2, x + r + 4, y + r - 1, z + 4, rgb, 0.8);
  return r + 2;
}

/** Textura de 16 x 16 píxeles de ruido gris: el "grano" de cada cubo. */
function texturaPixel() {
  const datos = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) {
    const r = Math.random();
    let v = 0.8 + 0.2 * Math.random();
    if (r < 0.12) v = 0.66; // motas oscuras
    else if (r > 0.94) v = 1;
    datos[i * 4] = datos[i * 4 + 1] = datos[i * 4 + 2] = v * 255;
    datos[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(datos, 16, 16);
  tex.magFilter = THREE.NearestFilter; // de cerca, píxeles nítidos
  tex.minFilter = THREE.NearestMipmapLinearFilter; // de lejos, se promedia: sin parpadeo
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / SUB, 1 / SUB); // las UV van en subunidades: una repetición por cubo
  tex.needsUpdate = true;
  return tex;
}

// Solares de una aldea, como desplazamientos (en columnas) desde su centro.
const SOLARES = [[0, 0], [4, 1], [-4, 2], [1, 5], [-3, -4], [5, -4], [-6, -2], [7, 3]];
const _plan = new Uint8Array(N * N); // 1 = esquina de casa, 2 = ocupado por una casa, 3 = huerto
const MAX_CASCOTES = 140;

function colorBioma(b) {
  switch (b) {
    case ARENA: case DESIERTO: return C_ARENA;
    case ROCA: return C_ROCA;
    case NIEVE: case TUNDRA: return C_NIEVE;
    case BOSQUE: return C_BOSQUE;
    case SABANA: return C_SABANA;
    default: return C_PRADO;
  }
}

// === Geometría de las torretas =============================================

function geoBaseTorreta() {
  const piedra = 0x8a8d93;
  const oscuro = 0x4c4f56;
  const p = [
    caja(11, 15, 11, 0, 7.5, 0, piedra),
    caja(14, 3, 14, 0, 16.5, 0, oscuro),
    caja(7, 3, 7, 0, 19.5, 0, 0x33363c),
  ];
  // Almenas en las esquinas y contrafuertes: silueta de fortín.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      p.push(caja(3, 3, 3, sx * 5.5, 19.5, sz * 5.5, piedra));
      p.push(caja(3, 6, 3, sx * 6, 3, sz * 6, oscuro));
    }
  }
  return fusionar(p);
}

function geoCabezaTorreta() {
  const metal = 0x5d636e;
  return fusionar([
    caja(8, 5, 9, 0, 0, 0, metal),
    caja(5, 2, 6, 0, 3.5, -0.5, 0x444a54),
    caja(1.6, 1.6, 11, -2.3, 0.4, 9, 0x2a2d33),
    caja(1.6, 1.6, 11, 2.3, 0.4, 9, 0x2a2d33),
    caja(2.4, 2.4, 2, -2.3, 0.4, 14, 0x15171a),
    caja(2.4, 2.4, 2, 2.3, 0.4, 14, 0x15171a),
    caja(3, 1.2, 0.6, 0, 1.2, 4.7, 0xff3a22), // visor rojo
  ]);
}

// === Cielo ==================================================================

const CIELO_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// El anillo se calcula de verdad: se lanza el rayo de visión desde un punto de
// la superficie de un planeta de radio 1 y se corta con el plano de los
// anillos. Las bandas dependen del radio del punto de corte.
const CIELO_FRAG = /* glsl */ `
  uniform vec3 uAlto;
  uniform vec3 uHorizonte;
  uniform vec3 uSol;
  uniform vec3 uAnillo; // normal del plano de los anillos
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizonte, uAlto, pow(h, 0.5));

    float dn = dot(d, uAnillo);
    if (dn < -0.001 && d.y > 0.0) {
      float t = -uAnillo.y / dn;
      float r = length(vec3(0.0, 1.0, 0.0) + d * t);
      if (r > 1.28 && r < 2.35) {
        float f = (r - 1.28) / 1.07;
        float bandas = 0.55 + 0.3 * sin(f * 95.0 + sin(f * 23.0) * 4.0) + 0.15 * sin(f * 411.0);
        bandas *= smoothstep(0.0, 0.05, f) * smoothstep(1.0, 0.9, f);
        bandas *= 1.0 - 0.85 * smoothstep(0.035, 0.0, abs(f - 0.6)); // división oscura
        col = mix(col, vec3(1.0, 0.95, 0.86), bandas * 0.5 * smoothstep(0.0, 0.3, d.y));
      }
    }

    float s = max(dot(d, uSol), 0.0);
    col += vec3(1.0, 0.93, 0.78) * (pow(s, 1400.0) * 4.0 + pow(s, 60.0) * 0.3 + pow(s, 6.0) * 0.08);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

// === Temporales =============================================================

// --- Minimapa ---------------------------------------------------------------
// Una textura toroidal de MAPA_N x MAPA_N celdas (1 celda = 1 columna de
// cubos) que la nave va rellenando con lo que sobrevuela. El HUD la dibuja
// centrada en el jugador; aquí solo se guarda "lo ya explorado".
const MAPA_N = 256;
const MAPA_VER = 52; // radio, en columnas, que se descubre alrededor de la nave
/** Desplazamientos [dx, dz] dentro del radio, de cerca a lejos: el mapa se abre en círculo. */
const MAPA_ORDEN = (() => {
  const lista = [];
  for (let dz = -MAPA_VER; dz <= MAPA_VER; dz++) {
    for (let dx = -MAPA_VER; dx <= MAPA_VER; dx++) {
      if (dx * dx + dz * dz <= MAPA_VER * MAPA_VER) lista.push([dx, dz]);
    }
  }
  lista.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  const plano = new Int8Array(lista.length * 2);
  lista.forEach((d, i) => plano.set(d, i * 2));
  return plano;
})();
/** Lineal 0..255 -> sRGB 0..255 (la paleta del terreno está en lineal). */
const A_SRGB = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  A_SRGB[i] = Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _uno = new THREE.Vector3(1, 1, 1);
const _s = new THREE.Vector3();
const _qId = new THREE.Quaternion();
const CERO = new THREE.Vector3();
const ARRIBA = new THREE.Vector3(0, 1, 0);
const _libres = [];

export class Planeta {
  /**
   * @param {THREE.Scene} escena
   * @param {import('./weapons.js').Armas} armas
   * @param {import('./effects.js').Efectos} efectos
   */
  constructor(escena, armas, efectos) {
    this.escena = escena;
    this.armas = armas;
    this.efectos = efectos;

    /** Notificaciones hacia main.js: 'explosion' (pos, nivel) · 'torreta' (pos) · 'torretaDestruida' (total) */
    this.alEvento = () => {};

    this.activo = false;
    /** Torretas destruidas en esta visita. */
    this.derribadas = 0;

    this.grupo = new THREE.Group();
    this.grupo.name = 'planeta';
    this.grupo.visible = false;
    escena.add(this.grupo);

    this.niebla = new THREE.Fog(0xa9d0f2, R * LADO * 0.36, R * LADO - 24);

    this._crearTrozos();
    this._crearMapa();
    this._crearCielo();
    this._crearNubes();
    this._crearTorretas();
    this._crearCascotes();

    this._sucios = 0; // trozos que hay que reconstruir porque les han excavado algo
    this._cx = 0;
    this._cz = 0;
    this._pendientes = 0;
    this._tiempo = 0;
    this._tGolpe = 0;
  }

  // === Construcción ========================================================

  _crearTrozos() {
    // Índices compartidos por todos los trozos: dos triángulos por cara.
    const indices = new Uint16Array(MAX_QUADS * 6);
    for (let i = 0; i < MAX_QUADS; i++) {
      const v = i * 4;
      indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }
    const atributoIndices = new THREE.BufferAttribute(indices, 1);

    this._material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      map: texturaPixel(),
      toneMapped: false,
    });
    this._material.color.setScalar(1.14); // compensa el oscurecimiento medio de la textura

    /** Pool fijo de trozos. */
    this._trozos = [];
    /** clave(cx, cz) -> trozo asignado a esa casilla. */
    this._mapa = new Map();
    for (let i = 0; i < DIAMETRO * DIAMETRO; i++) {
      const geo = new THREE.BufferGeometry();
      const pos = new THREE.BufferAttribute(new Int16Array(MAX_QUADS * 12), 3);
      const col = new THREE.BufferAttribute(new Uint8ClampedArray(MAX_QUADS * 12), 3, true);
      pos.setUsage(THREE.DynamicDrawUsage);
      const uv = new THREE.BufferAttribute(new Uint16Array(MAX_QUADS * 8), 2);
      col.setUsage(THREE.DynamicDrawUsage);
      uv.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pos);
      geo.setAttribute('color', col);
      geo.setAttribute('uv', uv);
      geo.setIndex(atributoIndices);
      geo.setDrawRange(0, 0);
      geo.boundingSphere = new THREE.Sphere();
      const malla = new THREE.Mesh(geo, this._material);
      malla.scale.setScalar(ESCALA);
      malla.visible = false;
      malla.matrixAutoUpdate = false;
      this.grupo.add(malla);
      this._trozos.push({
        cx: 0, cz: 0,
        asignado: false,
        pendiente: false,
        listo: false,
        sucio: false,
        malla, geo, pos, col, uv,
        alt: new Int16Array(BORDE * BORDE), // alturas en cubos, con margen de 1
        obj: new Uint8Array(N * N), // altura (subunidades) del objeto de cada columna; 0 = ninguno
        ancla: new Uint8Array(N * N), // casas: bit 0 = empieza una columna antes en X; bit 1 = en Z
        bio: new Uint8Array(N * N), // bioma de cada columna (color de los cascotes)
      });
    }
  }

  // === Minimapa =============================================================

  _crearMapa() {
    this._mapaPix = new Uint8Array(MAPA_N * MAPA_N * 4); // RGB + alfa (255 = explorado)
    this._mapaVisto = new Uint8Array(MAPA_N * MAPA_N);
    const textura = new THREE.DataTexture(this._mapaPix, MAPA_N, MAPA_N, THREE.RGBAFormat);
    textura.wrapS = THREE.RepeatWrapping;
    textura.wrapT = THREE.RepeatWrapping;
    textura.magFilter = THREE.NearestFilter;
    textura.minFilter = THREE.NearestFilter;
    textura.needsUpdate = true;
    /** Lo que necesita el HUD para dibujar el minimapa. */
    this.mapa = { textura, celdas: MAPA_N, metros: B };
    this._mapaCursor = 0;
    this._mapaX = null; // columna del jugador la última vez (null = aún sin situar)
    this._mapaZ = 0;
    this._mapaSucio = false;
    this._tMapa = 0;
  }

  _reiniciarMapa() {
    this._mapaPix.fill(0);
    this._mapaVisto.fill(0);
    this._mapaCursor = 0;
    this._mapaX = null;
    this.mapa.textura.needsUpdate = true;
  }

  /** Borra una fila o columna de la textura: lo que hubiera pertenece a otra zona del mundo. */
  _mapaBorrar(indice, esColumna) {
    for (let n = 0; n < MAPA_N; n++) {
      const k = esColumna ? (n << 8) | indice : (indice << 8) | n;
      this._mapaVisto[k] = 0;
      this._mapaPix[k * 4 + 3] = 0;
    }
    this._mapaSucio = true;
  }

  /** Un trozo ha cambiado (cráteres, árboles talados): sus celdas se vuelven a leer. */
  _mapaOlvidar(t) {
    for (let j = 0; j < N; j++) {
      const fila = ((t.cz * N + j) & 255) << 8;
      for (let i = 0; i < N; i++) this._mapaVisto[fila | ((t.cx * N + i) & 255)] = 0;
    }
  }

  /** Pinta la celda de la columna (gx, gz). Devuelve false si su trozo aún no existe. */
  _mapaPintar(gx, gz, k) {
    const cx = Math.floor(gx / N);
    const cz = Math.floor(gz / N);
    const t = this._mapa.get(clave(cx, cz));
    if (!t || !t.listo) return false;
    const i = gx - cx * N;
    const j = gz - cz * N;
    const c = j * N + i;
    const o = (j + 1) * BORDE + i + 1;
    const h = t.alt[o];
    let s = 0.92 + 0.16 * hash(gx, gz, SEMILLA + 99);
    let rgb;
    if (h < 0) {
      rgb = h <= -3 ? C_AGUA_HONDA : C_AGUA;
      if (h === -2) s *= 0.85;
    } else {
      const dx = gx - CAST.x;
      const dz = gz - CAST.z;
      const m = CAST.activo ? Math.max(Math.abs(dx), Math.abs(dz)) : 99;
      if (m <= CAST_MURO) {
        // Castillo: se lee la planta (muros claros, patio oscuro, núcleo turquesa).
        const est = estructura(dx, dz);
        const ax = Math.abs(dx);
        const az = Math.abs(dz);
        if (est === 0) rgb = dz > 0 && ax <= 1 ? C_LOSA : m <= 16 ? C_ADOQUIN : C_PRADO;
        else if (m <= 1) rgb = C_GEMA;
        else if (ax === 7 && az === 7) rgb = C_TEJA2; // tejados de los torreones
        else if (ax === 25 && az === 25) rgb = C_TEJA;
        else if (est <= 4 && m <= 12) rgb = C_LOSA; // escalinata
        else rgb = m <= 5 ? C_MARMOL : C_SILLAR;
        if (est > 4) s *= 0.88 + est * 0.02;
      } else {
        const bioma = t.bio[c];
        const obj = t.obj[c];
        if (EXCAVADO.size > 0 && EXCAVADO.has(claveCol(gx, gz))) rgb = C_QUEMADO;
        else if (obj === 31) rgb = C_TEJA;
        else if (obj > 0) rgb = bioma === DESIERTO || bioma === ARENA ? C_CACTUS : bioma === NIEVE || bioma === TUNDRA ? C_PINO : C_HOJA;
        else rgb = colorBioma(bioma);
      }
      // Relieve como en los mapas de bloques: claro si sube hacia el norte, oscuro si baja.
      const hN = t.alt[o - BORDE];
      if (h > hN) s *= 1.2;
      else if (h < hN) s *= 0.78;
    }
    const q = k * 4;
    const pix = this._mapaPix;
    pix[q] = A_SRGB[Math.min(255, (rgb[0] * s) | 0)];
    pix[q + 1] = A_SRGB[Math.min(255, (rgb[1] * s) | 0)];
    pix[q + 2] = A_SRGB[Math.min(255, (rgb[2] * s) | 0)];
    pix[q + 3] = 255;
    this._mapaVisto[k] = 1;
    return true;
  }

  /** Descubre el terreno alrededor de la nave, unas pocas celdas por frame. */
  _actualizarMapa(dt, p) {
    const ix = Math.floor(p.x / B);
    const iz = Math.floor(p.z / B);
    if (this._mapaX === null) {
      this._mapaX = ix;
      this._mapaZ = iz;
    }
    // Al avanzar, la fila/columna que entra por el lado opuesto de la textura
    // toroidal todavía guarda terreno de hace 2 km: se borra.
    while (this._mapaX !== ix) {
      this._mapaX += Math.sign(ix - this._mapaX);
      this._mapaBorrar((this._mapaX + MAPA_N / 2) & 255, true);
    }
    while (this._mapaZ !== iz) {
      this._mapaZ += Math.sign(iz - this._mapaZ);
      this._mapaBorrar((this._mapaZ + MAPA_N / 2) & 255, false);
    }

    const total = MAPA_ORDEN.length / 2;
    let c = this._mapaCursor;
    let pintadas = 0;
    for (let n = 0; n < 1500 && pintadas < 140; n++) {
      const gx = ix + MAPA_ORDEN[c * 2];
      const gz = iz + MAPA_ORDEN[c * 2 + 1];
      if (++c === total) c = 0;
      const k = ((gz & 255) << 8) | (gx & 255);
      if (this._mapaVisto[k]) continue;
      if (this._mapaPintar(gx, gz, k)) pintadas++;
    }
    this._mapaCursor = c;
    if (pintadas > 0) this._mapaSucio = true;

    // La textura se sube a la GPU como mucho unas 8 veces por segundo.
    this._tMapa -= dt;
    if (this._mapaSucio && this._tMapa <= 0) {
      this._mapaSucio = false;
      this._tMapa = 0.12;
      this.mapa.textura.needsUpdate = true;
    }
  }

  _crearCielo() {
    this._matCielo = new THREE.ShaderMaterial({
      uniforms: {
        uAlto: { value: new THREE.Color(0x2c6ad2) },
        uHorizonte: { value: new THREE.Color(0xa9d0f2) },
        uSol: { value: DIR_SOL.clone() },
        uAnillo: { value: new THREE.Vector3(0.72, 0.5, -0.48).normalize() },
      },
      vertexShader: CIELO_VERT,
      fragmentShader: CIELO_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this._cielo = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), this._matCielo);
    this._cielo.frustumCulled = false;
    this._cielo.renderOrder = -10;
    this.grupo.add(this._cielo);
  }

  _crearNubes() {
    // Cubo blanco por arriba y gris por abajo.
    const geo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const v = pos.getY(i) > 0 ? 1 : 0.62;
      col[i * 3] = v;
      col[i * 3 + 1] = v;
      col[i * 3 + 2] = v * 1.03;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

    const piezasPorNube = 3;
    const total = P.nubes * piezasPorNube;
    this._nubes = new THREE.InstancedMesh(
      geo,
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      total,
    );
    this._nubes.frustumCulled = false;
    this._nubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.grupo.add(this._nubes);

    // Por pieza: posición base dentro de un cuadrado que se repite, y tamaño.
    this._nubeBase = new Float32Array(total * 3);
    this._nubeTam = new Float32Array(total * 3);
    this._ladoNubes = 3400;
  }

  _repartirNubes() {
    const L = this._ladoNubes;
    let k = 0;
    for (let i = 0; i < P.nubes; i++) {
      const x = Math.random() * L;
      const z = Math.random() * L;
      const y = 560 + Math.random() * 150;
      const ancho = 110 + Math.random() * 170;
      const fondo = 80 + Math.random() * 130;
      for (let j = 0; j < 3; j++, k++) {
        const f = j === 0 ? 1 : 0.35 + Math.random() * 0.4;
        this._nubeBase[k * 3] = x + (j === 0 ? 0 : (Math.random() - 0.5) * ancho);
        this._nubeBase[k * 3 + 1] = y + (j === 0 ? 0 : 14 + Math.random() * 10);
        this._nubeBase[k * 3 + 2] = z + (j === 0 ? 0 : (Math.random() - 0.5) * fondo);
        this._nubeTam[k * 3] = ancho * f;
        this._nubeTam[k * 3 + 1] = 26 + Math.random() * 12;
        this._nubeTam[k * 3 + 2] = fondo * f;
      }
    }
  }

  _crearTorretas() {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const total = T.max + TORRES_CAST.length;
    this._mallaBases = new THREE.InstancedMesh(geoBaseTorreta(), material, total);
    this._mallaCabezas = new THREE.InstancedMesh(geoCabezaTorreta(), material, total);
    for (const m of [this._mallaBases, this._mallaCabezas]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      this.grupo.add(m);
    }

    /**
     * Pool de torretas. Tienen la misma forma que los módulos del crucero
     * (vivo, pos, radio, tipo, vida, vidaMax) para que el radar, la marca de
     * blanco y las colisiones de los láseres las traten igual.
     */
    this.torretas = [];
    for (let i = 0; i < T.max; i++) {
      this.torretas.push({
        vivo: false,
        ocupada: false, // tiene base en el terreno (aunque esté destruida)
        castillo: false,
        tipo: 'torreta',
        pos: new THREE.Vector3(), // centro de la cabeza (esfera de colisión)
        base: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        radio: T.radio,
        vida: 0,
        vidaMax: T.vida,
        enfriamiento: 0,
        clave: 0,
      });
    }
    /** Casillas cuya torreta ya se destruyó (no reaparece al volver). */
    this._destruidas = new Set();

    // Torretas del castillo: fijas, más duras, y no dependen de los trozos de terreno.
    for (let i = 0; i < TORRES_CAST.length; i++) {
      this.torretas.push({
        vivo: false,
        ocupada: false,
        castillo: true,
        tipo: 'torreta',
        pos: new THREE.Vector3(),
        base: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        radio: T.radio,
        vida: 0,
        vidaMax: P.castillo.vidaTorreta,
        enfriamiento: 0,
        clave: -1,
      });
    }

    // Núcleo: el objetivo final. Un cristal de energía en el corazón de la
    // torre del homenaje, envuelto en un escudo mientras quede una torreta
    // del castillo en pie. Va en la misma lista para que el radar, la marca
    // de blanco y los láseres lo traten como un blanco más.
    this.nucleo = {
      vivo: false,
      ocupada: false,
      castillo: true,
      tipo: 'nucleo',
      pos: new THREE.Vector3(),
      radio: 12,
      vida: 0,
      vidaMax: P.castillo.vidaNucleo,
    };
    this.torretas.push(this.nucleo);
    /** Lo fija main.js: el núcleo solo es vulnerable en la fase 2 de la misión. */
    this.nucleoVulnerable = false;
    this.nucleoDestruido = false;

    this._cristal = new THREE.Mesh(
      new THREE.OctahedronGeometry(8, 0),
      new THREE.MeshBasicMaterial({ color: 0xff3fd0, toneMapped: false, fog: false }),
    );
    this._cristal.scale.set(1, 1.6, 1);
    this._escudoNucleo = new THREE.Mesh(
      new THREE.IcosahedronGeometry(17, 1),
      new THREE.MeshBasicMaterial({
        color: 0x49b6ff,
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        wireframe: false,
        side: THREE.DoubleSide,
      }),
    );
    this._mallaEscudo = new THREE.Mesh(
      new THREE.IcosahedronGeometry(17.3, 1),
      new THREE.MeshBasicMaterial({ color: 0x9fe0ff, wireframe: true, transparent: true, opacity: 0.55, toneMapped: false }),
    );
    this.grupo.add(this._cristal, this._escudoNucleo, this._mallaEscudo);
  }

  /** Torretas del castillo que siguen en pie. */
  get torretasCastillo() {
    let n = 0;
    for (const t of this.torretas) if (t.vivo && t.castillo && t.tipo === 'torreta') n++;
    return n;
  }

  /** El núcleo no recibe daño: fuera de la fase 2, o mientras lo cubran las torretas del castillo. */
  get nucleoBlindado() {
    return !this.nucleoVulnerable || this.torretasCastillo > 0;
  }

  /** Elige el emplazamiento del castillo y pone en pie sus defensas. */
  _levantarCastillo() {
    // Delante del punto de llegada, a una distancia fija y en un rumbo al azar.
    const rumbo = Math.random() * Math.PI * 2;
    const d = P.castillo.distancia;
    CAST.activo = true;
    CAST.x = Math.floor((LADO / 2 + Math.sin(rumbo) * d) / B);
    CAST.z = Math.floor((LADO / 2 + Math.cos(rumbo) * d) / B);
    CAST.base = 2; // siempre a 16 m sobre el mar: el foso tiene agua y la explanada se adapta

    let k = 0;
    for (const t of this.torretas) {
      if (!t.castillo || t.tipo !== 'torreta') continue;
      const [dx, dz] = TORRES_CAST[k++];
      t.ocupada = true;
      t.vivo = true;
      t.vida = t.vidaMax;
      t.base.set((CAST.x + dx + 0.5) * B, (CAST.base + estructura(dx, dz)) * B, (CAST.z + dz + 0.5) * B);
      t.pos.copy(t.base);
      t.pos.y += 24;
      t.quat.setFromAxisAngle(ARRIBA, Math.atan2(dx, dz));
      t.enfriamiento = 1 + Math.random() * T.cadencia;
    }

    const n = this.nucleo;
    n.vivo = true;
    n.vida = n.vidaMax;
    n.pos.set((CAST.x + 0.5) * B, (CAST.base + ALTO_PEDESTAL) * B + 15, (CAST.z + 0.5) * B);
    this.nucleoDestruido = false;
    for (const m of [this._cristal, this._escudoNucleo, this._mallaEscudo]) {
      m.position.copy(n.pos);
      m.visible = true;
    }
  }

  /** Centro del castillo en el mundo (para orientar la llegada y los avisos). */
  get posCastillo() {
    return this.nucleo.pos;
  }

  _crearCascotes() {
    // Cubitos que saltan al romper un bloque: 1 malla instanciada con color por instancia.
    this._mallaCascotes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      MAX_CASCOTES,
    );
    this._mallaCascotes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._mallaCascotes.setColorAt(0, new THREE.Color(1, 1, 1));
    this._mallaCascotes.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this._mallaCascotes.frustumCulled = false;
    this._mallaCascotes.count = 0;
    this.grupo.add(this._mallaCascotes);
    this._cPos = new Float32Array(MAX_CASCOTES * 3);
    this._cVel = new Float32Array(MAX_CASCOTES * 3);
    this._cCol = new Float32Array(MAX_CASCOTES * 3);
    this._cVida = new Float32Array(MAX_CASCOTES);
    this._cTam = new Float32Array(MAX_CASCOTES);
    this._cCursor = 0;
  }

  /** Lanza `n` cascotes del color `rgb` (terna lineal 0..255) desde un punto. */
  _cascotes(x, y, z, rgb, n, tam) {
    for (let k = 0; k < n; k++) {
      const i = this._cCursor;
      this._cCursor = (i + 1) % MAX_CASCOTES;
      const j = i * 3;
      this._cPos[j] = x + (Math.random() - 0.5) * 5;
      this._cPos[j + 1] = y + Math.random() * 2;
      this._cPos[j + 2] = z + (Math.random() - 0.5) * 5;
      this._cVel[j] = (Math.random() - 0.5) * 26;
      this._cVel[j + 1] = 9 + Math.random() * 20;
      this._cVel[j + 2] = (Math.random() - 0.5) * 26;
      const v = (0.75 + Math.random() * 0.4) / 255;
      this._cCol[j] = rgb[0] * v;
      this._cCol[j + 1] = rgb[1] * v;
      this._cCol[j + 2] = rgb[2] * v;
      this._cVida[i] = 0.7 + Math.random() * 0.9;
      this._cTam[i] = tam * (0.5 + Math.random() * 0.8);
    }
  }

  _actualizarCascotes(dt) {
    const matrices = this._mallaCascotes.instanceMatrix.array;
    const colores = this._mallaCascotes.instanceColor.array;
    let k = 0;
    for (let i = 0; i < MAX_CASCOTES; i++) {
      if (this._cVida[i] <= 0) continue;
      this._cVida[i] -= dt;
      if (this._cVida[i] <= 0) continue;
      const j = i * 3;
      this._cVel[j + 1] -= 45 * dt; // gravedad
      this._cPos[j] += this._cVel[j] * dt;
      this._cPos[j + 1] += this._cVel[j + 1] * dt;
      this._cPos[j + 2] += this._cVel[j + 2] * dt;
      const e = this._cTam[i] * Math.min(1, this._cVida[i] * 3); // se encogen al final
      _v.set(this._cPos[j], this._cPos[j + 1], this._cPos[j + 2]);
      _m.compose(_v, _qId, _s.set(e, e, e));
      _m.toArray(matrices, k * 16);
      colores[k * 3] = this._cCol[j];
      colores[k * 3 + 1] = this._cCol[j + 1];
      colores[k * 3 + 2] = this._cCol[j + 2];
      k++;
    }
    this._mallaCascotes.count = k;
    if (k > 0) {
      this._mallaCascotes.instanceMatrix.needsUpdate = true;
      this._mallaCascotes.instanceColor.needsUpdate = true;
    }
  }

  // === Ciclo de una visita =================================================

  /**
   * Prepara un mundo nuevo (semilla y aspecto al azar). Los trozos quedan en
   * cola: hay que llamar a `generar` hasta que devuelva 0 antes de mostrarlo.
   */
  preparar() {
    SEMILLA = (Math.random() * 0x7fffffff) | 0;

    const tema = TEMAS[Math.floor(Math.random() * TEMAS.length)];
    C_PRADO = lin(tema.prado);
    C_BOSQUE = lin(tema.bosque);
    C_HOJA = lin(tema.hoja);
    C_HOJA2 = lin(tema.hoja2);
    this._matCielo.uniforms.uAlto.value.set(tema.alto);
    this._matCielo.uniforms.uHorizonte.value.set(tema.horizonte);
    this.niebla.color.set(tema.horizonte);

    EXCAVADO.clear();
    TALADO.clear();
    this._sucios = 0;
    this._cVida.fill(0);
    this._mapa.clear();
    for (const t of this._trozos) {
      t.sucio = false;
      t.asignado = false;
      t.listo = false;
      t.pendiente = false;
      t.malla.visible = false;
    }
    for (const t of this.torretas) {
      t.vivo = false;
      t.ocupada = false;
    }
    this._destruidas.clear();
    this.derribadas = 0;
    this._reiniciarMapa();
    this._levantarCastillo(); // antes de generar terreno: el castillo forma parte de él
    this._repartirNubes();
    this._recentrar(0, 0);
  }

  /** Muestra u oculta la superficie (y pone o quita la niebla de la escena). */
  mostrar(visible) {
    this.activo = visible;
    this.grupo.visible = visible;
    this.escena.fog = visible ? this.niebla : null;
  }

  /** Coloca la nave en el punto de llegada: alta, sobre el centro del mundo, morro algo abajo. */
  colocarJugador(jugador) {
    const x = LADO / 2;
    const z = LADO / 2;
    const y = Math.max(P.altitudLlegada, this.altura(x, z) + 260);
    // Morro hacia el castillo: aparece entre la bruma a los pocos segundos.
    const c = this.posCastillo;
    jugador.situar(x, y, z, Math.atan2(-(c.x - x), -(c.z - z)), -0.16);
  }

  // === Consultas ===========================================================

  /** Altura del suelo (o del agua) en metros bajo el punto (x, z). */
  altura(x, z) {
    const cx = Math.floor(x / LADO);
    const cz = Math.floor(z / LADO);
    const t = this._mapa.get(clave(cx, cz));
    let h;
    if (t && t.listo) {
      const i = Math.floor((x - cx * LADO) / B);
      const j = Math.floor((z - cz * LADO) / B);
      h = t.alt[(j + 1) * BORDE + i + 1];
    } else {
      h = alturaBloque(Math.floor(x / B), Math.floor(z / B));
    }
    return h < 0 ? AGUA_Y * ESCALA : h * B;
  }

  /** ¿El punto está bajo el terreno? (los láseres mueren ahí) */
  bajoTierra(p) {
    return p.y < 520 && p.y < this.altura(p.x, p.z);
  }

  /** Torretas en pie dentro del alcance de dibujado. */
  get torretasVivas() {
    let n = 0;
    for (const t of this.torretas) if (t.vivo && !t.castillo) n++;
    return n;
  }

  /** Trozos que faltan por generar. */
  get pendientes() {
    return this._pendientes;
  }

  // === Destrucción del terreno =============================================

  /**
   * Un proyectil llega al punto `p`. Si toca el suelo o un objeto, lo rompe
   * (excava el cubo o arranca el árbol/casa) y devuelve true.
   */
  impacto(p) {
    if (p.y > 560) return false;
    const gx = Math.floor(p.x / B);
    const gz = Math.floor(p.z / B);
    const cx = Math.floor(gx / N);
    const cz = Math.floor(gz / N);
    const t = this._mapa.get(clave(cx, cz));
    if (!t || !t.listo) return p.y < this.altura(p.x, p.z);

    const i = gx - cx * N;
    const j = gz - cz * N;
    const h = t.alt[(j + 1) * BORDE + i + 1];
    const suelo = h < 0 ? AGUA_Y * ESCALA : h * B;
    if (p.y < suelo) {
      if (h < 0) this._cascotes(p.x, suelo, p.z, C_BLANCO, 3, 1.3); // salpicadura
      else this._excavar(gx, gz, suelo, colorBioma(t.bio[j * N + i]));
      return true;
    }
    const alto = t.obj[j * N + i];
    if (alto > 0 && p.y < suelo + alto * ESCALA) {
      const a = t.ancla[j * N + i];
      const esCasa = alto === 31;
      TALADO.add(claveCol(gx - (a & 1), gz - (a >> 1)));
      this._marcar(cx, cz);
      this._cascotes(p.x, p.y, p.z, esCasa ? C_TABLAS : t.bio[j * N + i] === DESIERTO ? C_CACTUS : C_HOJA, 9, 2.6);
      if (esCasa) this._cascotes(p.x, p.y, p.z, C_TEJA, 6, 2.2);
      return true;
    }
    return false;
  }

  /** ¿Hay una torreta en pie sobre esa columna o pegada a ella? (no se excava bajo ellas) */
  _hayTorreta(gx, gz) {
    for (const t of this.torretas) {
      if (!t.ocupada) continue;
      if (Math.abs(Math.floor(t.base.x / B) - gx) <= 1 && Math.abs(Math.floor(t.base.z / B) - gz) <= 1) return true;
    }
    return false;
  }

  /** Quita un cubo de la columna alcanzada y, a veces, de alguna vecina. */
  _excavar(gx, gz, suelo, rgb) {
    const x = (gx + 0.5) * B;
    const z = (gz + 0.5) * B;
    this._cascotes(x, suelo, z, rgb, 5, 2.4);
    this._cascotes(x, suelo, z, C_TIERRA, 3, 2);
    if (this._hayTorreta(gx, gz)) return;
    this._bajar(gx, gz, 1);
    if (Math.random() < 0.35) this._bajar(gx + 1, gz, 1);
    if (Math.random() < 0.35) this._bajar(gx - 1, gz, 1);
    if (Math.random() < 0.35) this._bajar(gx, gz + 1, 1);
    if (Math.random() < 0.35) this._bajar(gx, gz - 1, 1);
  }

  /**
   * Cráter redondo (explosiones grandes).
   * @param {number} radio en columnas
   * @param {number} hondo cubos que baja el centro
   */
  crater(x, z, radio, hondo) {
    const gx = Math.floor(x / B);
    const gz = Math.floor(z / B);
    for (let dz = -radio; dz <= radio; dz++) {
      for (let dx = -radio; dx <= radio; dx++) {
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > radio + 0.3) continue;
        this._bajar(gx + dx, gz + dz, Math.max(1, Math.round(hondo * (1 - d / (radio + 1)))));
      }
    }
    this._cascotes(x, this.altura(x, z), z, C_TIERRA, 22, 3.4);
  }

  /** Baja `n` cubos una columna, se lleva por delante lo que tuviera encima y marca los trozos afectados. */
  _bajar(ix, iz, n) {
    const k = claveCol(ix, iz);
    EXCAVADO.set(k, (EXCAVADO.get(k) || 0) - n);

    const cx = Math.floor(ix / N);
    const cz = Math.floor(iz / N);
    const i = ix - cx * N;
    const j = iz - cz * N;
    const t = this._mapa.get(clave(cx, cz));
    if (t && t.listo && t.obj[j * N + i] > 0) {
      const a = t.ancla[j * N + i];
      TALADO.add(claveCol(ix - (a & 1), iz - (a >> 1)));
    }

    // El trozo de la columna y, si está en el borde, sus vecinos (comparten margen).
    const x0 = i === 0 ? -1 : 0;
    const x1 = i === N - 1 ? 1 : 0;
    const z0 = j === 0 ? -1 : 0;
    const z1 = j === N - 1 ? 1 : 0;
    for (let dz = z0; dz <= z1; dz++) for (let dx = x0; dx <= x1; dx++) this._marcar(cx + dx, cz + dz);
  }

  _marcar(cx, cz) {
    const t = this._mapa.get(clave(cx, cz));
    if (t && t.listo && !t.sucio) {
      t.sucio = true;
      this._sucios++;
    }
  }

  // === Daño y colisiones ===================================================

  /**
   * Daña una torreta o el núcleo.
   * @returns {boolean} true si el daño se aplicó; false si lo absorbió el escudo del núcleo.
   */
  danarTorreta(t, dano) {
    if (!t.vivo) return true;

    if (t.tipo === 'nucleo') {
      if (this.nucleoBlindado) {
        // -1 = todavía no toca (fase 1); si no, torretas del castillo que faltan.
        this.alEvento('nucleoBlindado', this.nucleoVulnerable ? this.torretasCastillo : -1);
        return false;
      }
      t.vida -= dano;
      if (t.vida <= 0) {
        t.vivo = false;
        this.nucleoDestruido = true;
        this._cristal.visible = false;
        this.efectos.explosion(t.pos, 3);
        this.efectos.onda(t.pos, 260);
        this.crater(t.pos.x, t.pos.z, 5, 4);
        this._cascotes(t.pos.x, t.pos.y, t.pos.z, C_GEMA, 30, 4);
        this.alEvento('explosion', t.pos, 3);
        this.alEvento('nucleoDestruido');
      }
      return true;
    }

    t.vida -= dano;
    if (t.vida <= 0) {
      t.vivo = false;
      t.ocupada = false; // el fortín entero desaparece en el cráter
      this.derribadas++;
      this.crater(t.base.x, t.base.z, 2, 2);
      this._cascotes(t.base.x, t.base.y + 12, t.base.z, C_ROCA, 26, 3.6);
      this.efectos.explosion(t.pos, 2);
      this.alEvento('explosion', t.pos, 2);
      if (t.castillo) {
        const quedan = this.torretasCastillo;
        this.alEvento('torretaCastillo', quedan);
        if (quedan === 0) this.alEvento('escudoNucleoCaido', this.nucleo.pos);
      } else {
        this._destruidas.add(t.clave);
        this.alEvento('torretaDestruida', this.derribadas);
      }
    }
    return true;
  }

  /**
   * Choque de la nave con el suelo: rebota hacia arriba y pierde casco.
   * @returns {boolean} true si este frame hay contacto.
   */
  colisionJugador(jugador) {
    const p = jugador.pos;
    const ad = jugador.adelante;
    const suelo = Math.max(this.altura(p.x, p.z), this.altura(p.x + ad.x * 12, p.z + ad.z * 12)) + 3.5;
    if (p.y >= suelo) return false;

    p.y = suelo;
    // Endereza el morro: sin esto la nave seguiría arando el terreno.
    if (ad.y < 0.22) {
      _v.copy(ad);
      _v.y = 0.3;
      _v.normalize();
      _q.setFromUnitVectors(ad, _v);
      jugador.nave.quaternion.premultiply(_q);
    }
    if (this._tGolpe <= 0) {
      this._tGolpe = 0.45;
      jugador.recibirImpacto(24);
      _v.copy(p);
      _v.y -= 3;
      this.efectos.chispas(_v, 0xffc070, 14);
    }
    return true;
  }

  // === Actualización =======================================================

  /**
   * @param {number} dt
   * @param {import('./player.js').Jugador} jugador
   * @param {boolean} combate false = las torretas no disparan (hipersalto, derrota)
   */
  actualizar(dt, jugador, combate = true) {
    this._tiempo += dt;
    this._tGolpe -= dt;
    const p = jugador.pos;

    // El cielo sigue al jugador: nunca se alcanza.
    this._cielo.position.copy(p);

    // Trozos: al cambiar de casilla se reciclan los que quedan atrás.
    const cx = Math.floor(p.x / LADO);
    const cz = Math.floor(p.z / LADO);
    if (cx !== this._cx || cz !== this._cz) this._recentrar(cx, cz);
    if (this._pendientes > 0) this.generar(P.chunksPorFrame);

    // Trozos con destrozos nuevos: se rehacen como mucho dos por frame.
    if (this._sucios > 0) {
      let hechos = 0;
      for (const t of this._trozos) {
        if (!t.sucio) continue;
        this._construir(t);
        if (++hechos >= 2) break;
      }
    }
    this._actualizarCascotes(dt);

    this._actualizarNubes(p);
    this._actualizarMapa(dt, p);
    this._actualizarTorretas(dt, jugador, combate);
  }

  _actualizarNubes(p) {
    const L = this._ladoNubes;
    const deriva = this._tiempo * 7; // viento
    const matrices = this._nubes.instanceMatrix.array;
    const n = this._nubes.count;
    for (let k = 0; k < n; k++) {
      const o = k * 3;
      // Posición relativa al jugador, repetida cada L metros.
      let dx = (this._nubeBase[o] + deriva - p.x) % L;
      let dz = (this._nubeBase[o + 2] - p.z) % L;
      if (dx < 0) dx += L;
      if (dz < 0) dz += L;
      _v.set(p.x + dx - L / 2, this._nubeBase[o + 1], p.z + dz - L / 2);
      _s.set(this._nubeTam[o], this._nubeTam[o + 1], this._nubeTam[o + 2]);
      _m.compose(_v, _qId, _s);
      _m.toArray(matrices, k * 16);
    }
    this._nubes.instanceMatrix.needsUpdate = true;
  }

  _actualizarTorretas(dt, jugador, combate) {
    const bases = this._mallaBases.instanceMatrix.array;
    const cabezas = this._mallaCabezas.instanceMatrix.array;
    let nb = 0;
    let nc = 0;

    for (let i = 0; i < this.torretas.length; i++) {
      const t = this.torretas[i];
      if (!t.ocupada) continue;

      _m.compose(t.base, _qId, _uno);
      _m.toArray(bases, nb * 16);
      nb++;
      if (!t.vivo) continue;

      _v.subVectors(jugador.pos, t.pos);
      const dist = _v.length();
      if (dist < T.alcance * 1.3 && jugador.vivo) {
        // Apunta con algo de anticipo y sin bajar el cañón por debajo del horizonte.
        _w.copy(jugador.pos).addScaledVector(jugador.velocidad, (dist / T.rapidezBala) * 0.75).sub(t.pos);
        if (_w.y < 0) _w.y = 0;
        _w.normalize();
        _m.lookAt(_w, CERO, ARRIBA);
        _q.setFromRotationMatrix(_m);
        t.quat.rotateTowards(_q, T.giro * dt);

        t.enfriamiento -= dt;
        if (combate && t.enfriamiento <= 0 && dist < T.alcance) {
          _v.set(0, 0, 1).applyQuaternion(t.quat);
          if (_v.dot(_w) > 0.985) {
            t.enfriamiento = T.cadencia * (0.8 + Math.random() * 0.4);
            _w.copy(t.pos).addScaledVector(_v, 15);
            this.armas.disparar(_w, _v, T.rapidezBala, T.dano, BANDO_ENEMIGO, 'torreta', 5.5);
            this.efectos.resplandor(_w, 16, 1.0, 0.3, 0.15);
            this.alEvento('torreta', t.pos);
          }
        }
      }

      _m.compose(t.pos, t.quat, _uno);
      _m.toArray(cabezas, nc * 16);
      nc++;
    }

    // Núcleo: gira y late; el escudo se ve mientras lo proteja alguna torreta.
    const n = this.nucleo;
    if (n.vivo) {
      const latido = 0.75 + 0.25 * Math.sin(this._tiempo * 5);
      this._cristal.rotation.y += dt * 1.3;
      this._cristal.material.color.setRGB(1.0 * latido, 0.25 * latido, 0.82 * latido);
      this.efectos.resplandor(n.pos, 34, 0.9 * latido, 0.2, 0.7 * latido);
      const blindado = this.torretasCastillo > 0;
      this._escudoNucleo.visible = blindado;
      this._mallaEscudo.visible = blindado;
      if (blindado) {
        this._mallaEscudo.rotation.y -= dt * 0.4;
        this._escudoNucleo.material.opacity = 0.2 + 0.1 * latido;
      }
    } else {
      this._escudoNucleo.visible = false;
      this._mallaEscudo.visible = false;
    }

    this._mallaBases.count = nb;
    this._mallaCabezas.count = nc;
    if (nb > 0) this._mallaBases.instanceMatrix.needsUpdate = true;
    if (nc > 0) this._mallaCabezas.instanceMatrix.needsUpdate = true;
  }

  // === Gestión de trozos ===================================================

  /** Reasigna el pool para que cubra el cuadrado centrado en la casilla (cx, cz). */
  _recentrar(cx, cz) {
    this._cx = cx;
    this._cz = cz;

    _libres.length = 0;
    for (const t of this._trozos) {
      if (t.asignado && Math.abs(t.cx - cx) <= R && Math.abs(t.cz - cz) <= R) continue;
      if (t.asignado) {
        const k = clave(t.cx, t.cz);
        this._mapa.delete(k);
        for (const torre of this.torretas) {
          if (torre.ocupada && torre.clave === k) {
            torre.ocupada = false;
            torre.vivo = false;
          }
        }
      }
      if (t.sucio) {
        t.sucio = false;
        this._sucios--;
      }
      t.asignado = false;
      t.listo = false;
      t.pendiente = false;
      t.malla.visible = false;
      _libres.push(t);
    }

    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const k = clave(cx + dx, cz + dz);
        if (this._mapa.has(k)) continue;
        const t = _libres.pop();
        t.cx = cx + dx;
        t.cz = cz + dz;
        t.asignado = true;
        t.pendiente = true;
        this._mapa.set(k, t);
      }
    }

    let n = 0;
    for (const t of this._trozos) if (t.pendiente) n++;
    this._pendientes = n;
  }

  /**
   * Genera hasta `maximo` trozos pendientes, empezando por los más cercanos.
   * @returns {number} trozos que siguen pendientes
   */
  generar(maximo) {
    for (let n = 0; n < maximo && this._pendientes > 0; n++) {
      let elegido = null;
      let menor = Infinity;
      for (const t of this._trozos) {
        if (!t.pendiente) continue;
        const d = Math.max(Math.abs(t.cx - this._cx), Math.abs(t.cz - this._cz));
        if (d < menor) {
          menor = d;
          elegido = t;
        }
      }
      if (!elegido) break;
      this._construir(elegido);
      this._pendientes--;
    }
    return this._pendientes;
  }

  /** Construye (o reconstruye) la malla de un trozo: suelo, paredes, vegetación y aldeas. */
  _construir(t) {
    const alt = t.alt;
    const gx0 = t.cx * N; // columna global de la esquina del trozo
    const gz0 = t.cz * N;

    // 1) Alturas, con una columna de margen para conocer a los vecinos.
    let hMin = Infinity;
    let hMax = -Infinity;
    for (let j = 0; j < BORDE; j++) {
      for (let i = 0; i < BORDE; i++) {
        const h = alturaBloque(gx0 + i - 1, gz0 + j - 1);
        alt[j * BORDE + i] = h;
        if (h < hMin) hMin = h;
        if (h > hMax) hMax = h;
      }
    }

    _pos = t.pos.array;
    _col = t.col.array;
    _uv = t.uv.array;
    _n = 0;
    t.obj.fill(0);
    t.ancla.fill(0);
    const S = SEMILLA;
    const densidad = P.arboles;
    const hayExcavado = EXCAVADO.size > 0;
    const hayTalado = TALADO.size > 0;

    // Casilla de la torreta de este trozo (si le toca): ahí no crece nada.
    let torreI = -9;
    let torreJ = -9;
    if (hash(t.cx, t.cz, S + 77) < T.probabilidad) {
      torreI = 5 + Math.floor(hash(t.cx, t.cz, S + 78) * 22);
      torreJ = 5 + Math.floor(hash(t.cx, t.cz, S + 79) * 22);
      // Se decide con la altura natural: un cráter no hace aparecer ni desaparecer torretas.
      if (alturaNatural(gx0 + torreI, gz0 + torreJ) < 1) torreI = -9;
      // Ni torretas sueltas ni aldeas dentro del recinto del castillo.
      if (CAST.activo && Math.max(Math.abs(gx0 + torreI - CAST.x), Math.abs(gz0 + torreJ - CAST.z)) <= CAST_LLANO + 4) torreI = -9;
    }
    const cercaCastillo =
      CAST.activo &&
      Math.abs(gx0 + N / 2 - CAST.x) < CAST_LLANO + N &&
      Math.abs(gz0 + N / 2 - CAST.z) < CAST_LLANO + N;

    // Aldea: algunos trozos reservan solares llanos de 2 x 2 columnas y un huerto.
    _plan.fill(0);
    if (!cercaCastillo && hash(t.cx, t.cz, S + 140) < P.aldeas) {
      const ai = 8 + Math.floor(hash(t.cx, t.cz, S + 141) * 14);
      const aj = 8 + Math.floor(hash(t.cx, t.cz, S + 142) * 14);
      for (let n = 0; n < SOLARES.length; n++) {
        const i = ai + SOLARES[n][0];
        const j = aj + SOLARES[n][1];
        if (i < 1 || j < 1 || i > N - 3 || j > N - 3) continue;
        const o = (j + 1) * BORDE + i + 1;
        const h = alt[o];
        if (h < 1 || alt[o + 1] !== h || alt[o + BORDE] !== h || alt[o + BORDE + 1] !== h) continue;
        if (Math.abs(i - torreI) <= 2 && Math.abs(j - torreJ) <= 2) continue;
        _plan[j * N + i] = 1;
        _plan[j * N + i + 1] = 2;
        _plan[(j + 1) * N + i] = 2;
        _plan[(j + 1) * N + i + 1] = 2;
      }
      for (let j = aj - 2; j < aj + 4; j++) {
        for (let i = ai + 9; i < ai + 14; i++) {
          if (i < N && j >= 0 && j < N && _plan[j * N + i] === 0) _plan[j * N + i] = 3;
        }
      }
    }

    // 2) Suelo, paredes y objetos de cada columna.
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const o = (j + 1) * BORDE + i + 1;
        const c = j * N + i;
        const h = alt[o];
        const gx = gx0 + i;
        const gz = gz0 + j;
        const x0 = i * SUB;
        const z0 = j * SUB;
        const x1 = x0 + SUB;
        const z1 = z0 + SUB;
        const tinte = 0.9 + 0.2 * hash(gx, gz, S + 99);
        // Posición respecto al castillo (99 = lejos).
        const cdx = gx - CAST.x;
        const cdz = gz - CAST.z;
        const cm = cercaCastillo ? Math.max(Math.abs(cdx), Math.abs(cdz)) : 99;
        const frio = fbm((gx * B) / 2100, (gz * B) / 2100, 2, S + 61) > 0.6;

        // --- Agua: una cara plana, más oscura cuanto más hondo; hielo en zonas frías ---
        if (h < 0) {
          t.bio[c] = AGUA;
          if (frio && h >= -2) {
            techo(x0, x1, AGUA_Y, z0, z1, C_HIELO, tinte);
            continue;
          }
          const f = Math.min(1, (-h - 1) / 3);
          _rgb[0] = C_AGUA[0] + (C_AGUA_HONDA[0] - C_AGUA[0]) * f;
          _rgb[1] = C_AGUA[1] + (C_AGUA_HONDA[1] - C_AGUA[1]) * f;
          _rgb[2] = C_AGUA[2] + (C_AGUA_HONDA[2] - C_AGUA[2]) * f;
          techo(x0, x1, AGUA_Y, z0, z1, _rgb, 0.95 + 0.5 * (tinte - 1));
          // Nenúfares en las orillas tranquilas.
          if (h === -1 && tinte > 1.075) cubo(x0 + 4, AGUA_Y, z0 + 5, x0 + 11, AGUA_Y + 1, z0 + 12, C_NENUFAR, 1);
          continue;
        }

        const hW = alt[o - 1];
        const hE = alt[o + 1];
        const hN = alt[o - BORDE];
        const hS = alt[o + BORDE];
        const pendiente = Math.max(Math.abs(h - hW), Math.abs(h - hE), Math.abs(h - hN), Math.abs(h - hS));
        const yM = h * B;
        const excavada = hayExcavado && EXCAVADO.has(claveCol(gx, gz));
        const plan = _plan[c];

        // --- Bioma ---
        let bioma;
        const aridez = fbm((gx * B) / 1900, (gz * B) / 1900, 2, S + 41);
        if (yM > 240 + (tinte - 1) * 200) bioma = NIEVE;
        else if (pendiente >= 3 || yM > 170) bioma = aridez > 0.58 ? DESIERTO : ROCA;
        else if (frio) bioma = TUNDRA;
        else if (h === 0) bioma = ARENA;
        else if (aridez > 0.6) bioma = DESIERTO;
        else if (fbm((gx * B) / 520, (gz * B) / 520, 2, S + 53) > 0.54) bioma = BOSQUE;
        else if (aridez > 0.53) bioma = SABANA;
        else bioma = PRADO;
        t.bio[c] = bioma;

        let cTop, cLado;
        switch (bioma) {
          case NIEVE: cTop = C_NIEVE; cLado = C_ROCA; break;
          case TUNDRA: cTop = C_NIEVE; cLado = C_TIERRA; break;
          case ROCA: cTop = C_ROCA; cLado = C_PIEDRA; break;
          case ARENA: cTop = C_ARENA; cLado = C_ARENISCA; break;
          case DESIERTO:
            cTop = pendiente >= 2 ? C_ROCA_ROJA : C_ARENA;
            cLado = pendiente >= 2 ? C_ROCA_ROJA : C_ARENISCA;
            break;
          case BOSQUE: cTop = C_BOSQUE; cLado = C_TIERRA; break;
          case SABANA: cTop = C_SABANA; cLado = C_TIERRA; break;
          default: cTop = C_PRADO; cLado = C_TIERRA; break;
        }
        const cFondo = bioma === DESIERTO ? C_ARENISCA : C_PIEDRA;
        // Borde de hierba (o nieve) en lo alto de la pared, como en los juegos de bloques.
        let labio = bioma === PRADO || bioma === BOSQUE || bioma === SABANA || bioma === TUNDRA || bioma === NIEVE;
        let cLabio = cTop;

        // --- Castillo: sillares en muros y torres, adoquín en el patio, madera en el puente ---
        const enCastillo = cm <= CAST_MURO;
        const est = enCastillo ? estructura(cdx, cdz) : 0;
        let cFondoCol = cFondo;
        const acx = Math.abs(cdx);
        const acz = Math.abs(cdz);
        if (enCastillo) {
          labio = false;
          t.bio[c] = ROCA;
          if (est === 0) {
            if (cdz > 0 && acx <= 1) cTop = tinte > 1.05 ? C_ADOQUIN : C_LOSA; // calzada de la puerta al homenaje
            else if (cm <= 16) cTop = tinte > 1.03 ? C_SILLAR2 : C_ADOQUIN; // patio de armas
            else {
              // Liza: hierba, con huertos al este y al oeste y calvas de tierra.
              t.bio[c] = PRADO;
              cTop = C_PRADO;
              if (acx >= 18 && acx <= 22 && acz <= 9) cTop = cdz & 1 ? C_TRIGO : C_SURCO;
              else if (tinte > 1.075) cTop = C_TIERRA;
            }
          } else if (cm <= 1) {
            cTop = C_GEMA;
          } else if (est <= 4 && cm <= 12) {
            cTop = C_LOSA; // escalinata
          } else if (cm <= 5) {
            cTop = (cdx + cdz) & 1 ? C_MARMOL : C_SILLAR; // damero claro en el homenaje
          } else if ((cm === 15 && est === 6) || (cm === 24 && est === 3)) {
            cTop = cdx & 1 ? C_TABLAS : C_PALMA; // adarves entablados
          } else if (cm >= 6 && cm <= 7 && est === 5) {
            cTop = (cdx + cdz) & 1 ? C_LOSA : C_ADOQUIN; // terraza baja
          } else {
            cTop = (cdx + cdz) & 1 ? C_SILLAR : C_SILLAR2; // damero suave en lo alto de torres y parapetos
          }
          cLado = C_SILLAR;
          cFondoCol = C_SILLAR2;
          cLabio = cTop;
        } else if (cm <= FOSO_1 && cm >= FOSO_0) {
          cTop = C_TABLAS; // puente sobre el foso
          cLado = C_TRONCO;
          labio = false;
        }

        // Detalle que solo cuesta color: flores, estratos de roca, huertos y quemaduras.
        let brillo = tinte;
        if (excavada) {
          cTop = bioma === DESIERTO || bioma === ARENA ? C_ARENISCA : C_QUEMADO;
          brillo *= 0.85;
          labio = false;
        } else if (plan === 3 && (bioma === PRADO || bioma === SABANA || bioma === BOSQUE)) {
          cTop = i & 1 ? C_TRIGO : C_SURCO;
        } else if (bioma === PRADO) {
          const flor = hash(gx >> 1, gz >> 1, S + 120);
          if (flor > 0.95 && tinte > 1.0) cTop = C_FLORES[Math.floor(flor * 1000) & 3];
        } else if (bioma === ROCA) {
          brillo *= h % 4 === 0 ? 0.8 : h % 4 === 2 ? 1.08 : 0.95;
        }

        // --- Cara superior, con oclusión en las esquinas que tocan cubos más altos ---
        const y = h * SUB;
        const a00 = (hW > h) + (hN > h) + (alt[o - BORDE - 1] > h);
        const a01 = (hW > h) + (hS > h) + (alt[o + BORDE - 1] > h);
        const a11 = (hE > h) + (hS > h) + (alt[o + BORDE + 1] > h);
        const a10 = (hE > h) + (hN > h) + (alt[o - BORDE + 1] > h);
        cara(
          x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0, cTop,
          brillo * (1 - 0.17 * a00), brillo * (1 - 0.17 * a01),
          brillo * (1 - 0.17 * a11), brillo * (1 - 0.17 * a10),
        );

        // --- Paredes hacia los vecinos más bajos, un tramo por cubo ---
        for (let lado = 0; lado < 4; lado++) {
          const hv = lado === 0 ? hE : lado === 1 ? hW : lado === 2 ? hS : hN;
          if (hv >= h) continue;
          const yFin = hv < 0 ? AGUA_Y : hv * SUB;
          let ya = y;
          for (let k = 0; ya > yFin; k++) {
            // A partir del quinto cubo, un solo tramo hasta abajo (acantilados).
            const yb = k >= 4 && !enCastillo ? yFin : Math.max(yFin, ya - SUB);
            let rgb = k === 0 ? cLado : k < 3 ? (bioma === NIEVE ? C_ROCA : cLado) : cFondoCol;
            let s = brillo * (k === 0 ? 1 : 0.92 - 0.04 * Math.min(k, 3));
            if (enCastillo) {
              // Sillares: cada cubo de muro con su tono. El homenaje es de piedra
              // clara y el pie de la muralla exterior cría musgo junto al foso.
              const tono = hash(gx * 3 + lado, gz * 3 + k, S + 150);
              const alta = cm <= 5;
              // Tres piedras: clara en el homenaje, sillar en el recinto interior y más oscura en el exterior.
              rgb = alta ? (tono > 0.45 ? C_MARMOL : C_SILLAR) : cm >= 19 ? (tono > 0.5 ? C_SILLAR2 : C_PIEDRA) : tono > 0.5 ? C_SILLAR : C_SILLAR2;
              if (cm >= 24 && yb <= CAST.base * SUB && tono > 0.4) rgb = C_MUSGO;
              s = (0.86 + 0.24 * tono) * (k === 0 ? 1 : 0.94);
              pared(lado, x0, x1, z0, z1, yb, ya, rgb, s);
              const entero = ya - yb === SUB;
              // Cornisa en sombra bajo lo alto de cada torre; en el homenaje, además, un filete dorado.
              if (k === 0 && est >= 9 && entero) franja(lado, x0, x1, z0, z1, ya - 5, ya - 2, 0, SUB, C_SILLAR2, 0.62);
              if (k === 1 && alta && entero) franja(lado, x0, x1, z0, z1, ya - 3, ya - 1, 0, SUB, C_ORO, 1.15);
              // Paños con adorno propio: vidriera del homenaje y pendones colgados.
              const sur = lado === 2;
              let adorno = 0; // 1 = vidriera, 2 = pendón
              if (sur && cdz === 5 && acx <= 1) adorno = 1;
              else if (sur && acx === 3 && (cdz === 5 || cdz === 18 || cdz === 26)) adorno = 2;
              else if (acx === 0 && cdz === -5 && lado === 3) adorno = 2;
              else if (acz === 0 && ((cdx === 5 && lado === 0) || (cdx === -5 && lado === 1))) adorno = 2;
              else if (acx === 7 && cdz === 8 && sur) adorno = 2;
              if (adorno === 1 && entero && k >= 1 && k <= 3) {
                const vidrio = k === 2 ? C_GEMA : acx === 0 ? C_ORO : C_PENDON2;
                franja(lado, x0, x1, z0, z1, yb, ya, acx === 0 ? 1 : cdx < 0 ? 4 : 0, acx === 0 ? 15 : cdx < 0 ? SUB : 12, vidrio, 1.5);
                franja(lado, x0, x1, z0, z1, yb, yb + 1, 0, SUB, C_CARBON, 1); // emplomado
              } else if (adorno === 2 && entero && k >= 1 && k <= 4) {
                const tela = cdz === 26 || acz === 0 ? C_PENDON2 : C_PENDON;
                franja(lado, x0, x1, z0, z1, k === 4 ? yb + 8 : yb, ya, 3, 13, k === 2 ? C_ORO : tela, k === 2 ? 1.15 : 1.1);
              } else if (entero && k >= 1 && est >= 5 && tono > (alta ? 0.45 : 0.62) && ((gx + gz + k) & 1) === 0) {
                // Saeteras, y ventanas encendidas en el homenaje (con su arco).
                const luz = cm <= 8 && tono > (alta ? 0.6 : 0.8);
                panel(lado, x0, x1, z0, z1, yb + 4, ya - 3, luz ? C_VENTANA : C_SAETERA, luz ? 1.4 : 1);
                if (luz && alta) franja(lado, x0, x1, z0, z1, ya - 3, ya - 2, 7, 9, C_VENTANA, 1.4);
              }
              ya = yb;
              continue;
            }
            if (k === 0 && labio && ya - yb === SUB) {
              pared(lado, x0, x1, z0, z1, yb, ya - 4, rgb, s);
              pared(lado, x0, x1, z0, z1, ya - 4, ya, cLabio, s);
            } else {
              // Vetas de mineral asomando en la piedra.
              if (k > 0 && k < 4 && (rgb === C_PIEDRA || rgb === C_ROCA)) {
                const veta = hash(gx * 4 + lado, gz * 4 + k + h, S + 130);
                if (veta > 0.988) rgb = C_ORO;
                else if (veta > 0.95) rgb = C_CARBON;
                else if (veta < 0.006) rgb = C_GEMA;
              }
              pared(lado, x0, x1, z0, z1, yb, ya, rgb, s);
            }
            ya = yb;
          }
        }

        // --- Castillo: tejados, estandartes, campamento, mercado... ---
        if (cm <= CAST_LLANO) {
          const kc = claveCol(gx, gz);
          if (!excavada && !(hayTalado && TALADO.has(kc))) {
            const X = x0 + 8;
            const Z = z0 + 8;
            const azar = hash(gx, gz, S + 160);
            let alto = 0;
            let hayCasa = false;
            if (!enCastillo) {
              // Fuera de las murallas: barandillas del puente y dos obeliscos con fuego a su entrada.
              if (cm >= FOSO_0 && cm <= FOSO_1 && acx === 1 && cdz > 0) {
                const xb = cdx > 0 ? x1 - 2 : x0;
                cubo(xb, y, z0, xb + 2, y + 6, z1, C_TRONCO, 1.1);
                cubo(xb, y + 6, z0 + 6, xb + 2, y + 11, z0 + 10, C_TRONCO, 1.2);
              } else if (acx === 3 && cdz === FOSO_1 + 2) alto = obelisco(X, y, Z);
            } else if (est === 0) {
              if (cdz > 0 && acx <= 1) {
                // Puertas: dintel entre las torres, con rastrillo en la cara de fuera.
                if (cdz === 15 || cdz === 16) arcoPuerta(x0, y, z0, 4 * SUB, 7 * SUB, cdz === 16, cdz === 16 && cdx === 0);
                else if (cdz === 24 || cdz === 25) arcoPuerta(x0, y, z0, 3 * SUB, 5 * SUB, cdz === 25, cdz === 25 && cdx === 0);
              } else if (cm <= 14) {
                // Patio de armas.
                const esCasa = casaDelPatio(cdx, cdz);
                if (esCasa === 1) {
                  hayCasa = true;
                  alto = casa(x0, y, z0, hash(gx, gz, S + 112), hash(gx, gz, S + 113));
                  // Las casas pueden caer a caballo entre dos trozos: solo se anota lo que cabe en este.
                  for (let q = 1; q < 4; q++) {
                    const qi = i + (q & 1);
                    const qj = j + (q >> 1);
                    if (qi < N && qj < N) {
                      t.obj[qj * N + qi] = alto;
                      t.ancla[qj * N + qi] = q;
                    }
                  }
                } else if (esCasa === 0) {
                  if (cdx === -4 && cdz === 13) alto = pozo(X, y, Z);
                  else if (acx === 3 && (cdz === 13 || cdz === 10)) alto = puesto(X, y, Z, cdx > 0 ? C_PENDON : C_PENDON2);
                  else if (acx === 10 && acz === 10) alto = cipres(X, y, Z);
                  else if (acx === 2 && cdz >= 9 && cdz <= 12 && (cdz & 1) === 1) alto = brasero(X, y, Z); // flanquean la escalinata
                  else if (azar < 0.07) alto = barriles(X, y, Z);
                  else if (azar > 0.95) alto = heno(X, y, Z);
                }
              } else if (cm >= 17 && cm <= 23) {
                // Liza: avenida de estandartes, campamento al sur, arboleda al norte, huertos a los lados.
                if (acx === 2 && cdz >= 18 && cdz <= 22 && (cdz & 1) === 0) alto = estandarte(X, y, Z, cdz === 20 ? C_PENDON2 : C_PENDON);
                else if (cdz >= 18 && cdz <= 22 && acx >= 6 && acx <= 21 && acx % 5 === 1 && (cdz === 19 || cdz === 22)) {
                  alto = tienda(X, y, Z, (acx + cdz) & 1 ? C_PENDON : C_PENDON2);
                } else if (cdz === 20 && acx >= 8 && acx <= 20 && acx % 5 === 3) alto = brasero(X, y, Z); // hogueras del campamento
                else if (cdz <= -18 && (acx & 3) === 2 && ((cdz + 64) & 1) === 0) {
                  alto = azar > 0.5 ? roble(X, y, Z, azar, hash(gx, gz, S + 161)) : cipres(X, y, Z);
                } else if (acx >= 18 && acx <= 22 && acz <= 9) {
                  if (azar > 0.93) alto = heno(X, y, Z);
                } else if (acx >= 18 && acz >= 11 && acz <= 16 && (acz & 1) === 1 && (acx & 1) === 0 && cdx < 0) alto = muneco(X, y, Z);
                else if (acx >= 18 && acz >= 11 && acz <= 16 && azar < 0.12 && cdx > 0) alto = barriles(X, y, Z);
              }
            } else if (acx === 7 && acz === 7) {
              alto = tejado(X, y, Z, 26, C_TEJA2, C_PENDON); // torreones del homenaje
            } else if (acx === 2 && acz === 2) {
              alto = pinaculo(X, y, Z); // corona en torno al núcleo
            } else if (acx === 25 && acz === 25) {
              alto = tejado(X, y, Z, 31, C_TEJA, C_PENDON2); // bastiones de esquina
            } else if ((acx === 0 && cdz === -25) || (acz === 0 && acx === 25)) {
              alto = catapulta(X, y, Z);
            } else if ((acx === 12 && acz === 25) || (acz === 12 && acx === 25)) {
              alto = tejado(X, y, Z, 14, C_TEJA, C_PENDON);
            } else if (cm === 15 && est === 6 && (cdx + cdz + 64) % 6 === 0) {
              alto = brasero(X, y, Z); // luces del adarve interior
            } else if (cm === 24 && est === 3 && (cdx + cdz + 64) % 8 === 0) {
              alto = brasero(X, y, Z);
            } else if (cm === 4 && acx === 4 && acz === 4) {
              alto = brasero(X, y, Z); // esquinas de la terraza alta
            } else if (cm === 6 && (acx === 0 || acz === 0)) {
              alto = estandarte(X, y, Z, C_PENDON); // terraza baja, a los cuatro vientos
            }
            // 31 queda reservado a las casas (así las reconoce `impacto`).
            if (alto > 0) t.obj[c] = hayCasa ? 31 : alto === 31 ? 32 : Math.min(255, Math.ceil(alto));
          }
          continue; // en el recinto y su explanada no crece nada más
        }

        // --- Casas ---
        if (plan === 1) {
          if (!(hayTalado && TALADO.has(claveCol(gx, gz)))) {
            const alto = casa(x0, y, z0, hash(gx, gz, S + 112), hash(gx, gz, S + 113));
            t.obj[c] = alto;
            t.obj[c + 1] = alto; t.ancla[c + 1] = 1;
            t.obj[c + N] = alto; t.ancla[c + N] = 2;
            t.obj[c + N + 1] = alto; t.ancla[c + N + 1] = 3;
          }
          continue;
        }

        // --- Vegetación y rocas ---
        if (plan !== 0 || excavada || pendiente > 1) continue;
        if (Math.abs(i - torreI) <= 1 && Math.abs(j - torreJ) <= 1) continue;
        if (hayTalado && TALADO.has(claveCol(gx, gz))) continue;
        const azar1 = hash(gx, gz, S + 111);
        const a = hash(gx, gz, S + 112);
        const b = hash(gx, gz, S + 113);
        const cxs = x0 + 4 + Math.floor(a * 8);
        const czs = z0 + 4 + Math.floor(b * 8);
        let alto = 0;
        if (bioma === BOSQUE) {
          if (azar1 < 0.06 * densidad) {
            if (yM > 110 || b < 0.25) alto = pino(cxs, y, czs, a, b, yM > 170);
            else if (b > 0.78) alto = abedul(cxs, y, czs, a, b);
            else if (a > 0.9) alto = seta(cxs, y, czs, a, b);
            else alto = roble(cxs, y, czs, a, b);
          } else if (azar1 < 0.1 * densidad) {
            mata(x0 + 5, y, z0 + 5, b > 0.5 ? C_HOJA : C_HOJA2, 0.8);
          }
        } else if (bioma === PRADO) {
          if (azar1 < 0.007 * densidad) alto = b > 0.6 ? abedul(cxs, y, czs, a, b) : roble(cxs, y, czs, a, b);
          else if (azar1 < 0.03 * densidad) alto = arbusto(cxs, y, czs, a, b);
          else if (azar1 < 0.09 * densidad) mata(x0 + 5, y, z0 + 5, b > 0.6 ? C_FLORES[Math.floor(a * 4)] : C_BOSQUE, 0.95);
          else if (azar1 > 0.997) alto = penasco(cxs, y, czs, a, b, C_ROCA);
        } else if (bioma === SABANA) {
          if (azar1 < 0.005 * densidad) alto = roble(cxs, y, czs, a * 0.4, b);
          else if (azar1 < 0.02 * densidad) alto = arbusto(cxs, y, czs, a, b);
          else if (azar1 < 0.06 * densidad) mata(x0 + 5, y, z0 + 5, C_MATORRAL, 1);
          else if (azar1 > 0.994) alto = penasco(cxs, y, czs, a, b, C_ROCA);
        } else if (bioma === DESIERTO) {
          if (azar1 < 0.012 * densidad) alto = cactus(cxs, y, czs, a, b);
          else if (azar1 < 0.03 * densidad) mata(x0 + 5, y, z0 + 5, C_MATORRAL, 0.9);
          else if (azar1 > 0.99) alto = penasco(cxs, y, czs, a, b, C_ROCA_ROJA);
        } else if (bioma === ARENA) {
          if (azar1 < 0.035 * densidad) alto = palmera(cxs, y, czs, a, b);
        } else if (bioma === TUNDRA) {
          if (azar1 < 0.022 * densidad) alto = pino(cxs, y, czs, a, b, true);
          else if (azar1 > 0.985) alto = penasco(cxs, y, czs, a, b, C_HIELO);
        } else {
          if (azar1 < 0.012) alto = penasco(cxs, y, czs, a, b, bioma === NIEVE ? C_NIEVE : C_PIEDRA);
          else if (azar1 > 0.985 && yM < 300) alto = pino(cxs, y, czs, a, b, true);
        }
        if (alto > 0) t.obj[c] = alto === 31 ? 32 : Math.min(255, Math.ceil(alto)); // 31 queda reservado a las casas
      }
    }

    // 3) Sube la malla a la GPU (solo el tramo usado).
    for (const atr of [t.pos, t.col]) {
      atr.clearUpdateRanges();
      atr.addUpdateRange(0, _n * 12);
      atr.needsUpdate = true;
    }
    t.uv.clearUpdateRanges();
    t.uv.addUpdateRange(0, _n * 8);
    t.uv.needsUpdate = true;
    t.geo.setDrawRange(0, _n * 6);

    // Esfera envolvente a mano (en subunidades), con margen para los árboles.
    const yBajo = Math.min(hMin * SUB, AGUA_Y);
    const yAlto = hMax * SUB + 130; // margen para árboles, tejados y agujas
    const medio = (N * SUB) / 2;
    const semiAlto = (yAlto - yBajo) / 2;
    t.geo.boundingSphere.center.set(medio, yBajo + semiAlto, medio);
    t.geo.boundingSphere.radius = Math.sqrt(2 * (medio + 40) * (medio + 40) + semiAlto * semiAlto);

    t.malla.position.set(t.cx * LADO, 0, t.cz * LADO);
    t.malla.updateMatrix();
    t.malla.visible = true;
    t.pendiente = false;
    t.listo = true;
    if (t.sucio) {
      t.sucio = false;
      this._sucios--;
      this._mapaOlvidar(t); // el minimapa vuelve a leer este trozo
    }

    // 4) Torreta de este trozo.
    if (torreI >= 0) this._colocarTorreta(t, torreI, torreJ);
  }

  _colocarTorreta(t, i, j) {
    const k = clave(t.cx, t.cz);
    if (this._destruidas.has(k)) return;
    for (const torre of this.torretas) if (torre.ocupada && torre.clave === k) return; // ya está (reconstrucción)
    for (const torre of this.torretas) {
      if (torre.ocupada || torre.castillo) continue;
      const h = t.alt[(j + 1) * BORDE + i + 1];
      torre.ocupada = true;
      torre.vivo = true;
      torre.clave = k;
      torre.vida = T.vida;
      torre.base.set(t.cx * LADO + (i + 0.5) * B, h * B, t.cz * LADO + (j + 0.5) * B);
      torre.pos.copy(torre.base);
      torre.pos.y += 24;
      torre.quat.setFromAxisAngle(ARRIBA, hash(t.cx, t.cz, 5) * Math.PI * 2);
      torre.enfriamiento = 1.5 + Math.random() * T.cadencia;
      return;
    }
  }
}

// Terna auxiliar para colores calculados (el agua interpola entre dos tonos).
const _rgb = [0, 0, 0];
