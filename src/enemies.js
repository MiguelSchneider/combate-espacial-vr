// ---------------------------------------------------------------------------
// enemies.js — Crucero enemigo (módulos destructibles, barrera de escudo y
// secuencia de destrucción) y escuadrón de cazas con IA.
//
// Crucero: está fijo en el origen del mundo, con la eslora sobre el eje X.
//   - Casco en DOS secciones (proa y popa), cada una con su malla fusionada y
//     su malla de luces. Mientras está entero se ven como una sola nave; al
//     morir se separan y quedan a la deriva.
//   - Módulos destructibles (cada uno con vida y esfera de colisión):
//       2 generadores de escudo, 6 torretas y el puente de mando.
//   - Barrera: burbuja de energía (shader) alrededor del puente. Mientras
//     quede algún generador, absorbe todos los disparos; con uno solo parpadea.
//
// Cazas: 1 InstancedMesh para todo el escuadrón. Giran hacia su objetivo con
// velocidad angular limitada, lo que produce curvas suaves y alabeo natural.
// Salen del hangar de uno en uno, y el crucero lanza refuerzos cuando pierde
// un generador.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';
import { caja, cilindro, esfera, extruir, colorear, fusionar } from './geom.js';
import { BANDO_ENEMIGO } from './weapons.js';
import { materialBlindaje, materialBlindajeDanos, conDanos, materialLuz, focos, MAX_DANOS } from './materiales.js';
import { azar } from './texturas.js';

// --- Volúmenes de colisión del casco: [ancho(x), alto(y), fondo(z), x, y, z] --
const COLISION = [
  [520, 50, 110, 0, 0, 0], // cuerpo principal
  [360, 24, 70, -20, 37, 0], // cubierta superior
  [120, 34, 70, 320, -4, 0], // proa
  [70, 22, 40, 415, -6, 0], // punta de proa
  [60, 64, 124, -290, 0, 0], // bloque de motores
  [36, 40, 30, -120, 69, 0], // torre del puente
  [14, 8, 14, 100, 53, 0], // pilón del generador superior
  [14, 10, 14, -40, -30, 0], // pilón del generador inferior
  [92, 10, 52, -120, 54, 0], // terraza inferior de la superestructura
  [66, 10, 42, -120, 64, 0], // terraza superior
  [34, 16, 60, 177, 33, 0], // escalón delantero de la cubierta
  [28, 8, 50, 208, 29, 0], // rampa de proa
];

const GRIS_CASCO = 0xb4bbc6;
const GRIS_MEDIO = 0x959ca7;
const GRIS_OSCURO = 0x6b727c;
const ACENTO_ROJO = 0x8f2f26; // pintura de escuadrón
const INTERIOR = 0x4a1a10; // sección quemada que queda a la vista al partirse

// --- Geometría visible, repartida en dos secciones que encajan en x = 0 ------
// Cada sección: centro de giro (para la deriva) y lista de cajas con color.
const SECCIONES = [
  {
    centro: [170, 0, 0],
    deriva: [13, -3, 5], // m/s tras la ruptura
    giro: [0.02, 0.035, -0.05], // rad/s
    cajas: [
      [260, 50, 110, 130, 0, 0, GRIS_CASCO],
      [160, 24, 70, 80, 37, 0, GRIS_MEDIO],
      [120, 34, 70, 320, -4, 0, GRIS_MEDIO],
      [14, 8, 14, 100, 53, 0, GRIS_OSCURO],
      [210, 8, 4, 105, 6, 56, GRIS_OSCURO],
      [210, 8, 4, 105, 6, -56, GRIS_OSCURO],
      [130, 4, 74, 65, 50, 0, GRIS_OSCURO],
      [1, 44, 104, 0.6, 0, 0, INTERIOR],
    ],
  },
  {
    centro: [-150, 0, 0],
    deriva: [-10, 4, -4],
    giro: [-0.03, -0.02, 0.04],
    cajas: [
      [260, 50, 110, -130, 0, 0, GRIS_CASCO],
      [200, 24, 70, -100, 37, 0, GRIS_MEDIO],
      [60, 64, 124, -290, 0, 0, GRIS_OSCURO],
      [36, 40, 30, -120, 69, 0, GRIS_CASCO],
      [14, 10, 14, -40, -30, 0, GRIS_OSCURO],
      [210, 8, 4, -105, 6, 56, GRIS_OSCURO],
      [210, 8, 4, -105, 6, -56, GRIS_OSCURO],
      [170, 4, 74, -85, 50, 0, GRIS_OSCURO],
      [1, 44, 104, -0.6, 0, 0, INTERIOR],
    ],
  },
];

// Posiciones de los módulos. `normal` indica hacia dónde "mira" la superficie
// (las torretas no pueden disparar a través de su propio casco).
const TORRETAS = [
  { pos: [150, 53, 22], normal: 1 },
  { pos: [-60, 53, -22], normal: 1 },
  { pos: [-185, 53, 18], normal: 1 },
  { pos: [330, 17, 0], normal: 1 },
  { pos: [140, -29, 0], normal: -1 },
  { pos: [-170, -29, 0], normal: -1 },
];
const GENERADORES = [
  [100, 68, 0],
  [-40, -46, 0],
];
const PUENTE = [-120, 98, 0];

// Focos bajo el casco: [x, y, z]. Cuelgan de mástiles a unos 18 m de la panza,
// repartidos para cubrirla entera sin chocar con quillas, depósitos ni baterías.
const FOCOS = [
  [-235, -43, 48], [-235, -43, -48],
  [-150, -43, 48], [-150, -43, -48],
  [-65, -43, 48], [-65, -43, -48],
  [30, -43, 48], [30, -43, -48],
  [120, -43, 48], [120, -43, -48],
  [200, -49, 0],
  [300, -42, 22], [300, -42, -22],
  [-290, -54, 0],
];

// Barrera del puente: semiejes del elipsoide y radio de colisión equivalente.
const BARRERA_RADIOS = new THREE.Vector3(43, 39, 43);
const BARRERA_COLISION = 41;
const MAX_ONDAS = 4;

// Volumen aproximado del crucero (semiejes) que los cazas procuran no atravesar.
// Posiciones de todos los módulos: los greebles las evitan para no taparlos.
const PUNTOS_MODULOS = [...TORRETAS.map((t) => t.pos), ...GENERADORES, PUENTE];

const ZONA_CRUCERO = new THREE.Vector3(470, 125, 85);

// Estados de la IA de los cazas.
const PERSEGUIR = 0; // se acerca al jugador
const ATACAR = 1; // dentro de alcance: dispara si lo tiene en el cono
const EVADIR = 2; // rompe el ataque con un viraje lateral
const REAGRUPAR = 3; // se aleja para preparar otra pasada

const DURACION_AGONIA = 6; // segundos de explosiones antes de partirse

const CERO = new THREE.Vector3();
const _v = new THREE.Vector3();
const _obj = new THREE.Vector3();
const _deseo = new THREE.Vector3();
const _local = new THREE.Vector3();
const _frente = new THREE.Vector3();
const _arriba = new THREE.Vector3();
const _lateral = new THREE.Vector3();
const _aJugador = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _boca = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _uno = new THREE.Vector3(1, 1, 1);

// --- Geometrías --------------------------------------------------------------

/** ¿Cae esta pieza de costado dentro de la boca de un hangar? (Deben quedar despejadas.) */
function enHangar(gx, gy, ancho) {
  return gx + ancho / 2 > 15 && gx - ancho / 2 < 85 && gy > -17 && gy < 7;
}

/** ¿Hay un módulo (torreta, generador, puente) cerca de este punto del casco? */
function hayModuloCerca(x, y, z, margen) {
  for (const m of PUNTOS_MODULOS) {
    if (Math.abs(m[0] - x) < margen && Math.abs(m[2] - z) < margen && Math.abs(m[1] - y) < 40) return true;
  }
  return false;
}

/**
 * "Greebles": cientos de bloques, conductos y antenas repartidos por las
 * superficies de una caja del casco. Es lo que da escala a una nave capital:
 * sin ellos un bloque de 500 m parece un juguete. Van fusionados en la malla
 * de la sección, así que no añaden ni una draw call.
 */
function greebles(p, def, rnd, densidad) {
  const [w, h, d, x, y, z] = def;
  const TONOS = [GRIS_CASCO, GRIS_MEDIO, GRIS_OSCURO, 0x7f8691, 0xc9cfd8];
  const tono = () => TONOS[Math.floor(rnd() * TONOS.length)];

  // Caras superior e inferior: bloques bajos de planta variada.
  const nPlano = Math.round(((w * d) / 380) * densidad);
  for (let i = 0; i < nPlano; i++) {
    const lado = rnd() < 0.6 ? 1 : -1;
    const gw = 4 + rnd() * 18, gd = 4 + rnd() * 14, gh = 0.8 + rnd() * rnd() * 7;
    const gx = x + (rnd() - 0.5) * (w - gw), gz = z + (rnd() - 0.5) * (d - gd);
    const gy = y + lado * (h / 2 + gh / 2);
    if (hayModuloCerca(gx, gy, gz, 20)) continue;
    p.push(caja(gw, gh, gd, gx, gy, gz, tono()));
    // De vez en cuando, un segundo cuerpo encima: torres y casetas.
    if (rnd() < 0.22) p.push(caja(gw * 0.5, gh * 1.4, gd * 0.5, gx, gy + lado * gh * 1.1, gz, tono()));
  }

  // Costados: placas y contrafuertes pegados a los flancos.
  const nLado = Math.round(((w * h) / 260) * densidad);
  for (let i = 0; i < nLado; i++) {
    const lado = rnd() < 0.5 ? 1 : -1;
    const gw = 5 + rnd() * 24, gh = 2 + rnd() * 9, gd = 0.8 + rnd() * 3.2;
    const gx = x + (rnd() - 0.5) * (w - gw), gy = y + (rnd() - 0.5) * (h - gh);
    if (enHangar(gx, gy, gw)) continue;
    p.push(caja(gw, gh, gd, gx, gy, z + lado * (d / 2 + gd / 2), tono()));
  }

  // Segunda capa, mucho más fina: cajetines, válvulas y registros de 1 a 5 m.
  // Es la que hace que el casco siga teniendo detalle al pasar rozándolo.
  const nMicro = Math.round(((w * d) / 110) * densidad);
  for (let i = 0; i < nMicro; i++) {
    const lado = rnd() < 0.6 ? 1 : -1;
    const gw = 1 + rnd() * 4.5, gd = 1 + rnd() * 4.5, gh = 0.4 + rnd() * 2.2;
    const gx = x + (rnd() - 0.5) * (w - gw), gz = z + (rnd() - 0.5) * (d - gd);
    const gy = y + lado * (h / 2 + gh / 2);
    if (hayModuloCerca(gx, gy, gz, 12)) continue;
    const forma = rnd();
    if (forma < 0.1) {
      // Depósito cilíndrico tumbado.
      p.push(cilindro(gh * 0.7 + 0.4, gh * 0.7 + 0.4, gw + 2, 8, gx, gy + lado * 0.3, gz, tono(), 0, 0, Math.PI / 2));
    } else if (forma < 0.16) {
      p.push(esfera(1 + gh * 0.6, 8, 6, gx, gy - lado * gh * 0.3, gz, tono())); // cúpula de sensores
    } else {
      // Uno de cada treinta va pintado: rompe la monotonía del gris.
      p.push(caja(gw, gh, gd, gx, gy, gz, rnd() < 0.033 ? ACENTO_ROJO : tono()));
    }
  }
  const nMicroLado = Math.round(((w * h) / 85) * densidad);
  for (let i = 0; i < nMicroLado; i++) {
    const lado = rnd() < 0.5 ? 1 : -1;
    const gw = 1 + rnd() * 6, gh = 0.6 + rnd() * 3, gd = 0.4 + rnd() * 1.6;
    const gx = x + (rnd() - 0.5) * (w - gw), gy = y + (rnd() - 0.5) * (h - gh);
    if (enHangar(gx, gy, gw)) continue;
    p.push(caja(gw, gh, gd, gx, gy, z + lado * (d / 2 + gd / 2), tono()));
  }
  // Tuberías verticales en los costados.
  const nBajantes = Math.round((w / 22) * densidad);
  for (let i = 0; i < nBajantes; i++) {
    const lado = rnd() < 0.5 ? 1 : -1;
    const alto = h * (0.3 + rnd() * 0.6);
    const bx = x + (rnd() - 0.5) * (w - 2);
    if (enHangar(bx, -5, 1)) continue;
    p.push(cilindro(0.5, 0.5, alto, 6, bx, y + (rnd() - 0.5) * (h - alto), z + lado * (d / 2 + 0.6), GRIS_OSCURO));
  }

  // Conductos longitudinales y antenas en la cara superior.
  const nTubos = Math.round((w / 45) * densidad);
  for (let i = 0; i < nTubos; i++) {
    const largo = 30 + rnd() * 70;
    const gx = x + (rnd() - 0.5) * (w - largo), gz = z + (rnd() - 0.5) * (d - 4);
    const gy = y + h / 2 + 0.9;
    if (hayModuloCerca(gx, gy, gz, 14)) continue;
    p.push(cilindro(0.9, 0.9, largo, 6, gx, gy, gz, GRIS_OSCURO, 0, 0, Math.PI / 2));
    if (rnd() < 0.35) {
      const alto = 8 + rnd() * 16;
      p.push(caja(0.6, alto, 0.6, gx, y + h / 2 + alto / 2, gz + 3, GRIS_OSCURO));
    }
  }
}

/** Batería antiaérea decorativa (no dispara ni se puede destruir). `ny` = +1 arriba, -1 abajo. */
function bateria(p, x, y, z, ny, giro) {
  p.push(cilindro(1.9, 2.3, 1.2, 10, x, y + ny * 0.6, z, GRIS_OSCURO));
  p.push(caja(2.6, 1.8, 3, x, y + ny * 2.1, z, 0x555b64, 0, giro, 0));
  const c = Math.cos(giro), s = Math.sin(giro);
  for (const d of [-0.6, 0.6]) {
    // Dos cañones paralelos, orientados según `giro`.
    p.push(cilindro(0.2, 0.2, 5, 6, x + s * 3.4 + c * d, y + ny * 2.3, z + c * 3.4 - s * d, 0x24272c, Math.PI / 2, giro, 0));
  }
}

/**
 * Batería pesada decorativa: torre baja con dos cañones largos apuntando a proa.
 * `ny` = +1 sobre cubierta, -1 colgada de la panza.
 */
function bateriaPesada(p, x, y, z, ny) {
  p.push(cilindro(10, 11.5, 3, 16, x, y + ny * 1.5, z, GRIS_OSCURO));
  p.push(cilindro(8.5, 8.5, 1, 16, x, y + ny * 3.4, z, 0x555b64));
  p.push(extruir([[x - 9, z + 7], [x + 6, z + 7], [x + 11, z + 3], [x + 11, z - 3], [x + 6, z - 7], [x - 9, z - 7]], 7, y + ny * 7.2, GRIS_MEDIO));
  p.push(caja(10, 1.6, 10, x - 2, y + ny * 11.2, z, GRIS_OSCURO)); // telémetro
  p.push(caja(1.2, 2.4, 17, x - 2, y + ny * 11.4, z, 0x555b64));
  for (const dz of [-3, 3]) {
    p.push(cilindro(1.5, 1.5, 6, 10, x + 13, y + ny * 7.2, z + dz, 0x33373e, 0, 0, Math.PI / 2)); // manguito
    p.push(cilindro(0.85, 0.95, 26, 10, x + 28, y + ny * 7.2, z + dz, 0x24272c, 0, 0, Math.PI / 2)); // cañón
    p.push(cilindro(1.3, 1.3, 2, 10, x + 41, y + ny * 7.2, z + dz, 0x1a1c20, 0, 0, Math.PI / 2)); // freno de boca
  }
}

/** Elementos comunes a las dos mitades: chaflanes, contrafuertes, baterías. */
function detalleComun(p, proa, rnd) {
  const sx = proa ? 1 : -1;
  const cx = sx * 130; // centro en X de esta mitad del cuerpo principal

  // Chaflanes blindados en las cuatro aristas largas: quitan el aspecto de "ladrillo".
  for (const ly of [1, -1]) {
    for (const lz of [1, -1]) {
      p.push(caja(258, 11, 11, cx, ly * 25, lz * 55, GRIS_MEDIO, Math.PI / 4));
      p.push(caja(258, 2.2, 2.2, cx, ly * 19, lz * 57.4, GRIS_OSCURO)); // junquillo bajo el chaflán
    }
  }
  // Contrafuertes verticales cada 26 m a lo largo de los costados.
  for (let x = 13; x < 255; x += 26) {
    for (const lz of [1, -1]) {
      p.push(caja(3.2, 44, 3.4, sx * x, 0, lz * 56.6, GRIS_MEDIO));
      p.push(caja(4.4, 3, 4.4, sx * x, 20, lz * 57, GRIS_OSCURO));
      p.push(caja(4.4, 3, 4.4, sx * x, -20, lz * 57, GRIS_OSCURO));
    }
  }
  // Baterías antiaéreas a lo largo de los bordes de la cubierta y de la panza.
  for (let x = 24; x < 250; x += 34) {
    for (const lz of [1, -1]) {
      const px = sx * (x + rnd() * 8);
      if (!hayModuloCerca(px, 27, lz * 46, 14)) bateria(p, px, 25, lz * 46, 1, lz > 0 ? 0 : Math.PI);
      if (!hayModuloCerca(px, -27, lz * 42, 14)) bateria(p, px + 11, -25, lz * 42, -1, lz > 0 ? 0 : Math.PI);
    }
  }
  // Trinchera dorsal: dos muretes con travesaños sobre la cubierta superior.
  const largo = proa ? 150 : 76;
  const tx = proa ? 80 : -38;
  for (const lz of [1, -1]) p.push(caja(largo, 3.2, 1.6, tx, 53.5, lz * 7, GRIS_MEDIO));
  for (let x = 6; x < largo; x += 9) {
    const px = tx - largo / 2 + x;
    if (hayModuloCerca(px, 53, 0, 13)) continue;
    p.push(caja(1.4, 1.6, 13, px, 52.6, 0, GRIS_OSCURO));
    if (rnd() < 0.4) p.push(caja(4, 2.2, 5, px + 3, 53, (rnd() - 0.5) * 6, 0x7f8691));
  }
}

/** Mitad de proa: cuña afilada, escalones de cubierta, hangares y sensores. */
function detalleProa(p, rnd) {
  // Punta en cuña (planta poligonal) en dos alturas, con quilla inferior.
  p.push(extruir([[380, 35], [472, 7], [472, -7], [380, -35]], 20, -6, GRIS_CASCO));
  p.push(extruir([[380, 27], [455, 5], [455, -5], [380, -27]], 7, 7.5, GRIS_MEDIO));
  p.push(extruir([[300, 12], [468, 2.5], [468, -2.5], [300, -12]], 10, -24, GRIS_OSCURO));
  // Transición entre el cuerpo principal y la proa: hombros en cuña.
  p.push(extruir([[260, 55], [330, 35], [330, -35], [260, -55]], 30, -4, GRIS_MEDIO));
  // Franja de escuadrón pintada alrededor de la proa.
  for (const lz of [1, -1]) p.push(caja(9, 30, 0.5, 352, -4, lz * 35.3, ACENTO_ROJO));
  p.push(caja(9, 0.5, 70, 352, 13.3, 0, ACENTO_ROJO));

  // Escalones que bajan de la cubierta superior hacia la proa.
  p.push(caja(34, 16, 60, 177, 33, 0, GRIS_MEDIO));
  p.push(caja(28, 8, 50, 208, 29, 0, GRIS_CASCO));
  p.push(caja(30, 2, 64, 177, 42, 0, GRIS_OSCURO));
  for (const lz of [1, -1]) p.push(caja(60, 9, 3, 190, 29.5, lz * 31, GRIS_OSCURO, 0, 0, -0.22));

  // Hangares laterales: marco saliente, fondo oscuro y franja de aviso.
  for (const lz of [1, -1]) {
    p.push(caja(60, 14, 0.6, 50, -5, lz * 58.3, 0x07080a)); // boca del hangar
    p.push(caja(68, 2.6, 5, 50, 3.3, lz * 57.4, GRIS_MEDIO));
    p.push(caja(68, 2.6, 5, 50, -13.3, lz * 57.4, GRIS_MEDIO));
    p.push(caja(3.4, 19, 5, 17.5, -5, lz * 57.4, GRIS_MEDIO));
    p.push(caja(3.4, 19, 5, 82.5, -5, lz * 57.4, GRIS_MEDIO));
    p.push(caja(72, 1.2, 7, 50, 5.4, lz * 58, GRIS_OSCURO)); // visera
    for (let i = 0; i < 13; i++) {
      // Bandas amarillas y negras bajo la boca.
      p.push(caja(2.6, 1.3, 0.4, 19 + i * 5.2, -13.3, lz * 60, i % 2 ? 0x15171a : 0xd9a31c));
    }
    for (let x = 26; x <= 74; x += 12) p.push(caja(0.8, 13, 0.8, x, -5, lz * 58.7, 0x24272c)); // pilares interiores
  }

  // Artillería principal: una torre doble sobre la proa y dos bajo la panza.
  bateriaPesada(p, 268, 13, 0, 1);
  bateriaPesada(p, 70, -25, 30, -1);
  bateriaPesada(p, 70, -25, -30, -1);

  // Depósitos ventrales: cuatro cilindros largos con cinchas, colgados bajo la proa.
  for (const lz of [-1, 1]) {
    for (const z of [22, 40]) {
      p.push(cilindro(7, 7, 86, 14, 200, -33, lz * z, 0x9aa1ab, 0, 0, Math.PI / 2));
      p.push(esfera(7, 12, 8, 243, -33, lz * z, 0x9aa1ab));
      p.push(esfera(7, 12, 8, 157, -33, lz * z, 0x9aa1ab));
      for (const x of [170, 200, 230]) p.push(cilindro(7.5, 7.5, 2.2, 14, x, -33, lz * z, GRIS_OSCURO, 0, 0, Math.PI / 2));
    }
    p.push(caja(80, 2, 26, 200, -26.5, lz * 31, GRIS_OSCURO)); // bastidor
  }
  // Torre de sensores secundaria a media eslora.
  p.push(caja(16, 22, 14, 30, 60, -24, GRIS_MEDIO));
  p.push(caja(20, 3, 18, 30, 70, -24, GRIS_OSCURO));
  p.push(caja(10, 8, 9, 30, 75, -24, GRIS_CASCO));
  p.push(caja(0.7, 18, 0.7, 34, 88, -22, GRIS_OSCURO));

  // Mástil de sensores y antena parabólica sobre la proa.
  p.push(caja(1.2, 30, 1.2, 392, 28, 0, GRIS_OSCURO));
  p.push(caja(14, 0.8, 0.8, 392, 36, 0, GRIS_OSCURO));
  p.push(caja(9, 0.8, 0.8, 392, 30, 0, GRIS_OSCURO));
  p.push(cilindro(6, 6, 0.8, 16, 300, 20, -20, 0xc9cfd8, 0, 0, 0.5));
  p.push(cilindro(0.7, 0.7, 7, 6, 300, 16.5, -20, GRIS_OSCURO));
  for (let i = 0; i < 5; i++) {
    const alto = 6 + rnd() * 14;
    p.push(caja(0.5, alto, 0.5, 410 + rnd() * 40, 4 + alto / 2, (rnd() - 0.5) * 12, GRIS_OSCURO));
  }
}

/** Mitad de popa: terrazas del puente, motores, radiadores, quillas y mástil. */
function detallePopa(p, rnd) {
  // Superestructura escalonada alrededor de la torre del puente.
  p.push(caja(92, 10, 52, -120, 54, 0, GRIS_MEDIO));
  p.push(caja(66, 10, 42, -120, 64, 0, GRIS_CASCO));
  p.push(caja(96, 1.6, 56, -120, 59.4, 0, GRIS_OSCURO)); // cornisas
  p.push(caja(70, 1.6, 46, -120, 69.4, 0, GRIS_OSCURO));
  for (const lz of [1, -1]) {
    // Contrafuertes inclinados que sostienen la torre.
    p.push(caja(4, 34, 5, -104, 72, lz * 12, GRIS_OSCURO, lz * -0.28));
    p.push(caja(4, 34, 5, -136, 72, lz * 12, GRIS_OSCURO, lz * -0.28));
  }
  for (let i = 0; i < 40; i++) {
    // Detalle fino en las paredes de las terrazas.
    const nivel = rnd() < 0.5 ? 0 : 1;
    const ancho = nivel ? 66 : 92, fondo = nivel ? 42 : 52, y = nivel ? 64 : 54;
    const lz = rnd() < 0.5 ? 1 : -1;
    p.push(caja(2 + rnd() * 7, 2 + rnd() * 5, 1, -120 + (rnd() - 0.5) * (ancho - 8), y + (rnd() - 0.5) * 4, lz * (fondo / 2 + 0.5), 0x7f8691));
  }

  // Bloque de motores: carenado, cuatro propulsores auxiliares y radiadores.
  p.push(caja(64, 4, 128, -290, 34, 0, GRIS_MEDIO));
  p.push(caja(64, 4, 128, -290, -34, 0, GRIS_MEDIO));
  for (const ly of [1, -1]) {
    for (const lz of [1, -1]) {
      p.push(cilindro(6, 8, 9, 14, -324, ly * 22, lz * 54, 0x2a2d33, 0, 0, Math.PI / 2));
      p.push(cilindro(8.4, 8.4, 1.6, 14, -320.5, ly * 22, lz * 54, GRIS_MEDIO, 0, 0, Math.PI / 2));
    }
  }
  for (const lz of [1, -1]) {
    // Aletas de radiador: láminas finas en abanico a cada lado.
    for (let i = 0; i < 14; i++) p.push(caja(0.7, 46, 9, -316 + i * 4, 0, lz * 66, 0x2f3238));
    p.push(caja(60, 3, 3, -290, 24, lz * 66, GRIS_OSCURO));
    p.push(caja(60, 3, 3, -290, -24, lz * 66, GRIS_OSCURO));
  }
  // Anillos de refuerzo alrededor de cada tobera principal.
  for (const z of [-38, 0, 38]) {
    p.push(cilindro(21, 21, 1.4, 20, -326, 0, z, GRIS_OSCURO, 0, 0, Math.PI / 2));
    for (let a = 0; a < 6; a++) {
      const ang = (a / 6) * Math.PI * 2;
      p.push(caja(8, 1.4, 1.4, -324, Math.sin(ang) * 19.5, z + Math.cos(ang) * 19.5, 0x555b64));
    }
  }

  // Barquillas laterales con su propia batería.
  for (const lz of [1, -1]) {
    p.push(caja(84, 20, 9, -185, -4, lz * 60, GRIS_MEDIO));
    p.push(extruir([[-143, lz * 55.5], [-128, lz * 55.5], [-143, lz * 64.5]], 20, -4, GRIS_MEDIO));
    p.push(extruir([[-227, lz * 55.5], [-242, lz * 55.5], [-227, lz * 64.5]], 20, -4, GRIS_MEDIO));
    p.push(caja(80, 1.2, 10.5, -185, 6.6, lz * 60, GRIS_OSCURO));
    bateria(p, -165, 7, lz * 60, 1, lz > 0 ? 0 : Math.PI);
    bateria(p, -205, 7, lz * 60, 1, lz > 0 ? 0 : Math.PI);
    // Quillas ventrales gemelas.
    p.push(caja(170, 11, 5, -150, -30.5, lz * 32, GRIS_OSCURO));
    p.push(extruir([[-65, lz * 29.5], [-40, lz * 29.5], [-65, lz * 34.5]], 11, -30.5, GRIS_OSCURO));
  }

  // Alerones laterales de popa y derivas inclinadas sobre los motores: dan silueta.
  for (const lz of [-1, 1]) {
    p.push(extruir([[-196, lz * 60], [-304, lz * 60], [-304, lz * 112], [-266, lz * 112]], 4, 8, GRIS_MEDIO));
    p.push(extruir([[-250, lz * 100], [-304, lz * 100], [-304, lz * 113], [-270, lz * 113]], 6, 8, ACENTO_ROJO));
    p.push(caja(96, 1.5, 1.5, -252, 10.6, lz * 86, GRIS_OSCURO)); // larguero
    p.push(caja(52, 40, 2.6, -292, 52, lz * 46, GRIS_MEDIO, lz * 0.32));
    p.push(caja(52, 5, 3.2, -292, 70.5, lz * 52.2, ACENTO_ROJO, lz * 0.32));
    p.push(caja(8, 34, 3.4, -268, 50, lz * 45.6, GRIS_OSCURO, lz * 0.32));
  }
  bateriaPesada(p, -255, 36, 0, 1);

  // Mástil de comunicaciones de celosía sobre los motores.
  for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) p.push(caja(0.8, 40, 0.8, -285 + dx, 52, dz, GRIS_OSCURO));
  for (let y = 38; y <= 70; y += 8) {
    p.push(caja(7, 0.6, 0.6, -285, y, 3, GRIS_OSCURO));
    p.push(caja(7, 0.6, 0.6, -285, y, -3, GRIS_OSCURO));
    p.push(caja(0.6, 0.6, 7, -282, y, 0, GRIS_OSCURO));
    p.push(caja(0.6, 0.6, 7, -288, y, 0, GRIS_OSCURO));
  }
  p.push(cilindro(7, 7, 0.9, 16, -285, 74, 0, 0xc9cfd8, 0.5));
  p.push(caja(0.5, 14, 0.5, -285, 80, 0, GRIS_OSCURO));
}

/** Casco de una sección, ya centrado en su punto de giro. */
function geoSeccion(seccion, indice) {
  const p = seccion.cajas.map((c) => caja(...c));
  const rnd = azar(1234 + indice * 77);
  if (CFG.graficos.greebles > 0) {
    for (const c of seccion.cajas) {
      if (c[0] > 50 && c[1] > 15) greebles(p, c, rnd, CFG.graficos.greebles);
    }
  }
  detalleComun(p, indice === 0, rnd);
  // Mástiles y carcasas de los focos de la panza que caen en esta mitad.
  for (const [fx, fy, fz] of FOCOS) {
    if (fx > 0 !== (indice === 0)) continue;
    const techo = fx < -260 ? -36 : fx > 255 ? -19 : -25; // de dónde cuelga
    const alto = techo - fy;
    p.push(caja(0.9, alto, 0.9, fx, fy + alto / 2, fz, GRIS_OSCURO));
    p.push(caja(3.4, 0.7, 0.7, fx, fy + alto * 0.45, fz, GRIS_OSCURO)); // tirante
    p.push(caja(5, 1.6, 5, fx, fy - 0.4, fz, 0x24272c)); // pantalla del foco
    p.push(caja(6.5, 0.5, 6.5, fx, fy - 1.3, fz, 0x555b64)); // visera
  }
  if (indice === 0) detalleProa(p, rnd);
  else detallePopa(p, rnd);
  // Peanas de las torretas que caen en esta mitad.
  for (const t of TORRETAS) {
    const [x, y, z] = t.pos;
    if (x > 0 !== (indice === 0)) continue;
    p.push(cilindro(6, 7, 4, 12, x, y - 3 * t.normal, z, GRIS_OSCURO));
    p.push(cilindro(9, 10, 1.2, 12, x, y - 4.4 * t.normal, z, GRIS_MEDIO));
  }
  if (indice === 1) {
    // Toberas de los motores principales.
    for (const z of [-38, 0, 38]) {
      p.push(cilindro(15, 19, 12, 18, -325, 0, z, 0x2a2d33, 0, 0, Math.PI / 2));
      p.push(cilindro(19.5, 19.5, 2, 18, -321, 0, z, GRIS_MEDIO, 0, 0, Math.PI / 2));
    }
  }
  const geo = fusionar(p, 46);
  geo.translate(-seccion.centro[0], -seccion.centro[1], -seccion.centro[2]);
  geo.computeBoundingSphere();
  return geo;
}

/** Ventanas iluminadas y toberas de una sección: una malla sin iluminación. */
function geoLuces(seccion, indice) {
  const p = [];
  const VENTANA = 0xffe6a0;
  const proa = indice === 0;
  const rnd = azar(900 + indice);
  const FRIA = 0xbfe4ff;
  // Hileras de ventanas pequeñas: muchas y diminutas, así la nave parece enorme.
  for (let x = -252; x <= 252; x += 7) {
    if (x > 0 !== proa) continue;
    for (const y of [-18, -13, -8, 9, 14, 19]) {
      for (const lado of [1, -1]) {
        if (rnd() < 0.62) continue; // la mayoría están apagadas
        p.push(caja(1.8 + rnd() * 2.2, 0.9, 0.5, x, y, lado * 55.3, rnd() < 0.8 ? VENTANA : FRIA));
      }
    }
  }
  // Ventanas de la cubierta superior.
  for (let x = -190; x <= 150; x += 6) {
    if (x > 0 !== proa) continue;
    for (const y of [31, 36, 42]) {
      for (const lado of [1, -1]) {
        if (rnd() < 0.7) continue;
        p.push(caja(1.6, 0.8, 0.5, x, y, lado * 35.3, VENTANA));
      }
    }
  }
  // Luces de recorrido: trazos a lo largo de las cuatro aristas del casco.
  // Dibujan la silueta de la nave incluso en su cara en sombra.
  for (let x = 6; x < 256; x += 11) {
    const px = proa ? x : -x;
    const color = Math.round(x / 11) % 6 === 0 ? 0xff3524 : 0x9fe0ff;
    for (const ly of [1, -1]) for (const lz of [1, -1]) p.push(caja(4.5, 0.5, 0.5, px, ly * 31, lz * 61, color));
  }
  // Paneles iluminados grandes: miradores y bocas de mantenimiento.
  for (let i = 0; i < 22; i++) {
    const px = (proa ? 1 : -1) * (12 + rnd() * 236);
    const lz = rnd() < 0.5 ? 1 : -1;
    p.push(caja(5 + rnd() * 9, 2 + rnd() * 2.5, 0.5, px, -16 + rnd() * 32, lz * 55.35, rnd() < 0.7 ? VENTANA : FRIA));
  }
  if (proa) {
    // Interior de los hangares: tira de luz fría en el techo y balizas de guiado.
    for (const lz of [1, -1]) {
      p.push(caja(56, 0.7, 0.4, 50, 1.4, lz * 58.7, 0xcfe8ff));
      for (let x = 24; x <= 76; x += 6.5) p.push(caja(0.9, 0.5, 0.4, x, -11.4, lz * 58.7, 0xff8a2a));
    }
    // Ventanas de los escalones de cubierta.
    for (let z = -26; z <= 26; z += 4) if (rnd() < 0.6) p.push(caja(0.5, 0.9, 1.8, 194.3, 33 + (rnd() < 0.5 ? 3 : -3), z, VENTANA));
    // Balizas rojas de posición en la proa.
    p.push(caja(1.5, 1.5, 1.5, 451, -6, 0, 0xff2a1a));
    p.push(caja(1.2, 1.2, 1.2, 380, 14, 30, 0xff2a1a));
    p.push(caja(1.2, 1.2, 1.2, 380, 14, -30, 0xff2a1a));
  } else {
    for (let y = 56; y <= 84; y += 5) {
      for (const lado of [1, -1]) if (rnd() < 0.7) p.push(caja(1.6, 0.9, 0.5, -120 + (rnd() - 0.5) * 24, y, lado * 15.3, VENTANA));
    }
    // Ventanas de las terrazas de la superestructura.
    for (let x = -160; x <= -80; x += 4.5) {
      for (const lz of [1, -1]) {
        if (rnd() < 0.5) p.push(caja(1.8, 0.9, 0.5, x, 55, lz * 26.3, VENTANA));
        if (Math.abs(x + 120) < 30 && rnd() < 0.5) p.push(caja(1.8, 0.9, 0.5, x, 65, lz * 21.3, VENTANA));
      }
    }
    // Propulsores auxiliares.
    for (const ly of [1, -1]) for (const lz of [1, -1]) p.push(cilindro(5.6, 5.6, 0.8, 14, -328.2, ly * 22, lz * 54, 0x9fdcff, 0, 0, Math.PI / 2));
    // Interior incandescente de las toberas.
    const MOTOR = 0x9fdcff;
    for (const z of [-38, 0, 38]) p.push(cilindro(14, 14, 1, 18, -330.6, 0, z, MOTOR, 0, 0, Math.PI / 2));
  }
  const geo = fusionar(p);
  geo.translate(-seccion.centro[0], -seccion.centro[1], -seccion.centro[2]);
  geo.computeBoundingSphere();
  return geo;
}

/** Torreta con el cañón sobre +Z (el convenio de Object3D.lookAt). */
function geoTorreta() {
  const p = [
    esfera(4.6, 14, 10, 0, 0, 0, 0x5a606a),
    caja(6.5, 4.2, 7, 0, 0, 1.5, 0x3d424a),
    caja(7.6, 1.2, 4, 0, 2.4, 0.5, 0x2c3036), // visera blindada
    caja(1.2, 3, 5, -3.9, 0, 1, 0x2c3036), // mantelete lateral
    caja(1.2, 3, 5, 3.9, 0, 1, 0x2c3036),
  ];
  for (const x of [-1.7, 1.7]) {
    p.push(cilindro(0.95, 0.95, 4, 10, x, 0, 6, 0x2c3036, Math.PI / 2)); // manguito
    p.push(cilindro(0.55, 0.6, 9, 10, x, 0, 11.5, 0x7a2a22, Math.PI / 2)); // cañón
    p.push(cilindro(0.85, 0.85, 1.2, 10, x, 0, 15.6, 0x1c1e22, Math.PI / 2)); // freno de boca
  }
  return fusionar(p, 9);
}

function geoPuente() {
  const p = [
    caja(56, 16, 40, 0, 0, 0, 0x7b838f),
    caja(60, 3, 44, 0, -6.5, 0, 0x4c525c), // cornisa inferior
    caja(40, 6, 30, 0, 11, 0, 0x565c66),
    caja(22, 4, 18, 4, 16, 0, 0x6d7480),
    caja(2, 14, 2, -18, 20, 0, 0x33373e), // antenas
    caja(2, 20, 2, -10, 23, 8, 0x33373e),
    caja(0.6, 26, 0.6, 12, 30, -6, 0x33373e),
    cilindro(4.5, 4.5, 1, 14, -14, 15, -8, 0x8a909a), // antena parabólica
    cilindro(0.5, 0.5, 4, 6, -14, 13, -8, 0x33373e),
  ];
  const rnd = azar(55);
  for (let i = 0; i < 26; i++) {
    const gw = 3 + rnd() * 9, gh = 1.5 + rnd() * 4;
    p.push(caja(gw, gh, 1.2, (rnd() - 0.5) * 46, (rnd() - 0.5) * 10, (rnd() < 0.5 ? 1 : -1) * 20.5, 0x565c66));
  }
  return fusionar(p, 22);
}

/** Ventanales del puente (malla de luces hija del puente: desaparece con él). */
function geoLucesPuente() {
  const p = [caja(0.5, 2.6, 34, 28.3, 3, 0, 0xffe6a0), caja(0.5, 1.4, 24, 20.3, 12, 0, 0xffe6a0)];
  for (const lado of [1, -1]) {
    p.push(caja(44, 1.6, 0.5, 2, 3, lado * 20.3, 0xffe6a0));
    p.push(caja(1.4, 1.4, 1.4, -18, 27.5, 0, 0xff2a1a));
  }
  return fusionar(p);
}

/** Caza enemigo: fuselaje en punta con tres aletas radiales. Morro hacia +Z. */
function geoCaza() {
  const p = [];
  const cuerpo = new THREE.ConeGeometry(1.3, 8, 6);
  cuerpo.rotateX(Math.PI / 2); // la punta del cono pasa de +Y a +Z
  p.push(colorear(cuerpo, 0x9499a3));
  p.push(caja(1.7, 1.7, 1.6, 0, 0, -3.8, 0x2f3238)); // bloque motor
  p.push(cilindro(0.75, 0.95, 1.1, 10, 0, 0, -5, 0x1a1c20, Math.PI / 2)); // tobera
  p.push(esfera(0.72, 10, 8, 0, 0.55, 1.1, 0x0b0e13)); // cúpula del piloto
  p.push(cilindro(0.12, 0.12, 3.4, 6, -0.75, -0.55, 2.2, 0x1a1c20, Math.PI / 2)); // cañones
  p.push(cilindro(0.12, 0.12, 3.4, 6, 0.75, -0.55, 2.2, 0x1a1c20, Math.PI / 2));
  for (let i = 0; i < 3; i++) {
    const giro = (i * Math.PI * 2) / 3;
    const piezas = [
      [new THREE.BoxGeometry(0.2, 4.4, 4.2), 0, 2.7, -2.2, i === 0 ? 0x8b2f2a : 0x30343c], // aleta
      [new THREE.BoxGeometry(0.34, 0.5, 5.2), 0, 4.9, -2.0, 0x1f2227], // borde de ataque
      [new THREE.BoxGeometry(0.5, 1.4, 1.6), 0, 1.3, -1.2, 0x5a606a], // raíz
      [new THREE.BoxGeometry(0.26, 2.2, 1.2), 0, 3.0, -3.2, 0x4a4f58], // panel
    ];
    for (const [g, x, y, z, color] of piezas) {
      g.translate(x, y, z);
      g.rotateZ(giro);
      p.push(colorear(g, color));
    }
  }
  return fusionar(p, 5);
}

// --- Shader de la barrera ----------------------------------------------------
// Barato a propósito: una esfera pequeña en pantalla, sin texturas.
//   - Fresnel: el borde brilla más que el centro (aspecto de burbuja).
//   - Retícula de meridianos y paralelos que se desplaza lentamente.
//   - Ondas: cada impacto dibuja un anillo que se expande desde el punto tocado.
//   - uInestable: parpadeo cuando solo queda un generador.

const BARRERA_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vVista;
  varying vec3 vLocal;
  void main() {
    vLocal = position; // esfera unidad: sirve de coordenada sobre la burbuja
    vec4 mundo = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vVista = normalize(cameraPosition - mundo.xyz);
    gl_Position = projectionMatrix * viewMatrix * mundo;
  }
`;

const BARRERA_FRAG = /* glsl */ `
  uniform float uTiempo;
  uniform float uFuerza;
  uniform float uInestable;
  uniform vec3 uColor;
  uniform vec4 uOndas[${MAX_ONDAS}]; // xyz = punto en la esfera unidad, w = instante del impacto
  varying vec3 vNormal;
  varying vec3 vVista;
  varying vec3 vLocal;

  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vVista))), 2.2);

    float lat = asin(clamp(vLocal.y, -1.0, 1.0));
    float lon = atan(vLocal.z, vLocal.x);
    float a = abs(fract(lat * 4.0 - uTiempo * 0.15) - 0.5);
    float b = abs(fract(lon * 3.8197) - 0.5); // 24 meridianos
    float reticula = smoothstep(0.44, 0.5, max(a, b));
    float pulso = 0.6 + 0.4 * sin(uTiempo * 2.0 + vLocal.y * 6.0);

    float ondas = 0.0;
    for (int i = 0; i < ${MAX_ONDAS}; i++) {
      float edad = uTiempo - uOndas[i].w;
      if (edad < 1.2) {
        float d = distance(vLocal, uOndas[i].xyz);
        float anillo = 1.0 - smoothstep(0.0, 0.09, abs(d - edad * 0.9));
        ondas += anillo * exp(-edad * 3.5) + exp(-d * d * 60.0) * exp(-edad * 8.0);
      }
    }

    // Parpadeo irregular: dos senos de frecuencias no relacionadas.
    float corte = step(0.35, sin(uTiempo * 23.0) * sin(uTiempo * 7.3));
    float parpadeo = 1.0 - uInestable * 0.75 * corte;

    float alfa = uFuerza * parpadeo * (0.07 + fresnel * 0.55 + reticula * 0.22 * pulso);
    alfa += ondas * 0.9 * min(uFuerza * 2.0, 1.0);
    gl_FragColor = vec4(uColor + vec3(ondas * 0.6), alfa);
  }
`;

// ---------------------------------------------------------------------------

export class Enemigos {
  /**
   * @param {THREE.Scene} escena
   * @param {import('./weapons.js').Armas} armas
   * @param {import('./effects.js').Efectos} efectos
   */
  constructor(escena, armas, efectos) {
    this.armas = armas;
    this.efectos = efectos;

    /**
     * Notificaciones hacia main.js: (tipo, a, b) => void
     *   'explosion' (pos, nivel) · 'generadorCaido' (quedan) · 'escudosCaidos' (pos)
     *   'puenteBlindado' · 'oleada' (numero, cantidad) · 'refuerzos' (cantidad)
     *   'agonia' · 'ruptura' (pos) · 'torreta' (pos) · 'disparoCaza' (pos)
     */
    this.alEvento = () => {};

    this._crearCrucero(escena);
    this._crearAnimados();
    this._crearBarrera();
    this._crearCazas(escena);
    this.reiniciar();
  }

  // === Construcción ========================================================

  _crearCrucero(escena) {
    const grupo = new THREE.Group();
    grupo.name = 'crucero';
    escena.add(grupo);
    this.grupoCrucero = grupo;

    this._matLuces = materialLuz();
    /** Piezas con daños visibles: { nodo, u (uniformes del material), max (radio máximo de un boquete) }. */
    this._danables = [];

    // Dos secciones del casco, cada una con su punto de giro propio.
    this.secciones = SECCIONES.map((def, i) => {
      const nodo = new THREE.Group();
      nodo.position.fromArray(def.centro);
      const luces = new THREE.Mesh(geoLuces(def, i), this._matLuces);
      // Cada sección tiene su material: así cada una guarda sus propios boquetes.
      const mat = materialBlindajeDanos(1.6);
      nodo.add(new THREE.Mesh(geoSeccion(def, i), mat));
      nodo.add(luces);
      grupo.add(nodo);
      this._danables.push({ nodo, u: mat.danos, max: 12 });
      return {
        nodo,
        dano: this._danables[this._danables.length - 1],
        luces,
        centro: new THREE.Vector3().fromArray(def.centro),
        deriva: new THREE.Vector3().fromArray(def.deriva),
        giro: new THREE.Vector3().fromArray(def.giro),
        cajas: def.cajas,
      };
    });

    // Cajas de colisión del casco (válidas mientras el crucero está entero).
    this.cajas = COLISION.map(([w, h, d, x, y, z]) =>
      new THREE.Box3(
        new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2),
        new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2),
      ),
    );

    /** Lista plana de todos los módulos destructibles. */
    this._modulos = [];

    const gTorreta = geoTorreta();
    for (const t of TORRETAS) {
      const mat = materialBlindajeDanos(0.9);
      const malla = new THREE.Mesh(gTorreta, mat);
      malla.position.fromArray(t.pos);
      grupo.add(malla);
      const dano = { nodo: malla, u: mat.danos, max: 3.2 };
      this._danables.push(dano);
      this._modulos.push({
        tipo: 'torreta',
        malla,
        dano,
        pos: malla.position, // el crucero está en el origen: local = mundo
        radio: CFG.torreta.radio,
        vidaMax: CFG.torreta.vida,
        vida: 0,
        vivo: true,
        normal: new THREE.Vector3(0, t.normal, 0),
        enfriamiento: 0,
      });
    }

    // Generadores: cúpulas con brillo propio que late.
    this._matsGenerador = [];
    const gGenerador = new THREE.SphereGeometry(12, 24, 16);
    for (const g of GENERADORES) {
      const mat = conDanos(
        new THREE.MeshStandardMaterial({
          color: 0x2a86b3,
          emissive: 0x0f7fd6,
          emissiveIntensity: 1,
          roughness: 0.25,
          metalness: 0.2,
        }),
        1.3,
      );
      this._matsGenerador.push(mat);
      const malla = new THREE.Mesh(gGenerador, mat);
      malla.position.fromArray(g);
      grupo.add(malla);
      const dano = { nodo: malla, u: mat.danos, max: 6 };
      this._danables.push(dano);
      this._modulos.push({
        tipo: 'generador',
        malla,
        dano,
        pos: malla.position,
        radio: CFG.generador.radio,
        vidaMax: CFG.generador.vida,
        vida: 0,
        vivo: true,
      });
    }

    const matPuente = materialBlindajeDanos(1.3);
    const puente = new THREE.Mesh(geoPuente(), matPuente);
    puente.add(new THREE.Mesh(geoLucesPuente(), this._matLuces));
    puente.position.fromArray(PUENTE);
    grupo.add(puente);
    this.puente = {
      tipo: 'puente',
      malla: puente,
      dano: { nodo: puente, u: matPuente.danos, max: 9 },
      pos: puente.position,
      radio: CFG.puente.radio,
      vidaMax: CFG.puente.vida,
      vida: 0,
      vivo: true,
    };
    this._danables.push(this.puente.dano);
    this._modulos.push(this.puente);
  }

  /**
   * Abre (o agranda) un boquete en una pieza, en el punto de mundo indicado.
   * Si el impacto cae sobre un boquete existente, ese crece; si no, se abre
   * otro. Con la lista llena, crece el más cercano.
   * @param {{nodo: THREE.Object3D, u: object, max: number}} pieza
   * @param {THREE.Vector3} punto en coordenadas de mundo
   * @param {number} radio radio inicial del boquete (m)
   */
  _abrirBoquete(pieza, punto, radio) {
    const lista = pieza.u.uDanos.value;
    if (lista.length === 0) return; // daños visibles desactivados en CFG.graficos
    const n = pieza.u.uNumDanos.value;
    _local.copy(punto);
    pieza.nodo.worldToLocal(_local);

    let cercano = -1;
    let menor = Infinity;
    for (let i = 0; i < n; i++) {
      const d = lista[i];
      const dist = Math.hypot(d.x - _local.x, d.y - _local.y, d.z - _local.z) - d.w * 0.8;
      if (dist < menor) {
        menor = dist;
        cercano = i;
      }
    }
    if (cercano >= 0 && (menor < 0 || n >= MAX_DANOS)) {
      // Crece y se desplaza un poco hacia el nuevo impacto: los boquetes se alargan con las ráfagas.
      const d = lista[cercano];
      d.w = Math.min(pieza.max, d.w + radio * 0.14);
      d.x += (_local.x - d.x) * 0.2;
      d.y += (_local.y - d.y) * 0.2;
      d.z += (_local.z - d.z) * 0.2;
      return;
    }
    lista[n].set(_local.x, _local.y, _local.z, Math.min(pieza.max, radio));
    pieza.u.uNumDanos.value = n + 1;
  }

  /** Metralla y brasas en el punto de un impacto que arranca material. */
  _metralla(punto, escala) {
    if (Math.random() < 0.6) this.efectos._lanzarFragmento(punto, 38, escala);
    this.efectos.chispas(punto, 0xff9a3a, 4);
  }

  /**
   * Elementos animados del crucero:
   *   - Estelas de plasma de los siete motores (conos translúcidos con shader).
   *   - Campos de contención en las bocas de los hangares.
   *   - Antena de radar giratoria.
   */
  _crearAnimados() {
    // --- Estelas ---
    const conos = [];
    const estela = (x, y, z, radio, largo) => {
      const g = new THREE.CylinderGeometry(radio * 0.12, radio, largo, 20, 1, true);
      g.rotateZ(Math.PI / 2); // el eje del cono pasa a apuntar hacia -X (a popa)
      g.translate(x - largo / 2, y, z);
      conos.push(colorear(g, 0xffffff));
    };
    for (const z of [-38, 0, 38]) {
      estela(-331, 0, z, 13.5, 190);
      estela(-331, 0, z, 7, 90); // núcleo más corto y brillante
    }
    for (const ly of [1, -1]) for (const lz of [1, -1]) estela(-329, ly * 22, lz * 54, 5.4, 70);

    this._matEstela = new THREE.ShaderMaterial({
      uniforms: { uTiempo: { value: 0 }, uPotencia: { value: 1 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vFrente;
        void main() {
          vUv = uv;
          vec4 mundo = modelMatrix * vec4(position, 1.0);
          vec3 n = normalize(mat3(modelMatrix) * normal);
          // Las caras que miran a la cámara brillan más: da sensación de volumen.
          vFrente = abs(dot(n, normalize(cameraPosition - mundo.xyz)));
          gl_Position = projectionMatrix * viewMatrix * mundo;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTiempo;
        uniform float uPotencia;
        varying vec2 vUv;
        varying float vFrente;
        void main() {
          float t = vUv.y; // 0 en la tobera, 1 en la punta de la estela
          float caida = pow(1.0 - t, 1.8);
          // Diamantes de choque: bandas que se alejan de la tobera.
          float bandas = 0.75 + 0.25 * sin(t * 42.0 - uTiempo * 22.0);
          float parpadeo = 0.9 + 0.1 * sin(uTiempo * 47.0 + vUv.x * 12.0);
          float a = caida * bandas * parpadeo * (0.25 + 0.75 * vFrente * vFrente) * uPotencia;
          vec3 color = mix(vec3(0.25, 0.55, 1.0), vec3(0.85, 0.95, 1.0), caida * caida);
          gl_FragColor = vec4(color, a * 0.85);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this._estelas = new THREE.Mesh(fusionar(conos), this._matEstela);
    this._estelas.renderOrder = 2;
    this.grupoCrucero.add(this._estelas);

    // --- Campos de contención de los hangares ---
    const campos = [];
    for (const lz of [1, -1]) {
      const g = new THREE.PlaneGeometry(60, 14);
      if (lz < 0) g.rotateY(Math.PI);
      g.translate(50, -5, lz * 59);
      campos.push(colorear(g, 0xffffff));
    }
    this._matCampo = new THREE.ShaderMaterial({
      uniforms: { uTiempo: { value: 0 }, uPotencia: { value: 1 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTiempo;
        uniform float uPotencia;
        varying vec2 vUv;
        void main() {
          // Líneas de barrido que suben, borde reforzado y un pulso lento.
          float lineas = 0.5 + 0.5 * sin(vUv.y * 70.0 - uTiempo * 6.0);
          vec2 d = min(vUv, 1.0 - vUv);
          float borde = 1.0 - smoothstep(0.0, 0.06, min(d.x * 0.25, d.y));
          float pulso = 0.7 + 0.3 * sin(uTiempo * 1.7 + vUv.x * 9.0);
          float a = (0.07 + 0.1 * lineas * pulso + 0.5 * borde) * uPotencia;
          gl_FragColor = vec4(0.3, 0.75, 1.0, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this._campos = new THREE.Mesh(fusionar(campos), this._matCampo);
    this.grupoCrucero.add(this._campos);

    // --- Radar giratorio sobre la torre de sensores ---
    this._radar = new THREE.Mesh(
      fusionar([
        cilindro(1.2, 1.6, 5, 10, 0, 2.5, 0, GRIS_OSCURO),
        caja(22, 6, 1.2, 0, 8.5, 0, GRIS_MEDIO, 0.25),
        caja(24, 0.8, 2.2, 0, 5.4, 0.8, GRIS_OSCURO),
        caja(0.8, 7, 5, 0, 8.5, -2.6, GRIS_OSCURO),
      ], 10),
      materialBlindaje(),
    );
    // Hijo de la sección de proa (posición relativa a su centro): deriva con ella.
    this._radar.position.set(30 - SECCIONES[0].centro[0], 79, -24);
    this.secciones[0].nodo.add(this._radar);
  }

  _crearBarrera() {
    this._ondas = [];
    for (let i = 0; i < MAX_ONDAS; i++) this._ondas.push(new THREE.Vector4(0, 1, 0, -100));
    this._ondaCursor = 0;

    this._matBarrera = new THREE.ShaderMaterial({
      vertexShader: BARRERA_VERT,
      fragmentShader: BARRERA_FRAG,
      uniforms: {
        uTiempo: { value: 0 },
        uFuerza: { value: 1 },
        uInestable: { value: 0 },
        uColor: { value: new THREE.Color(0x3fb4ff) },
        uOndas: { value: this._ondas },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.barrera = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), this._matBarrera);
    this.barrera.position.fromArray(PUENTE);
    this.barrera.scale.copy(BARRERA_RADIOS);
    this.barrera.renderOrder = 2;
    this.grupoCrucero.add(this.barrera);
  }

  _crearCazas(escena) {
    this.mallaCazas = new THREE.InstancedMesh(
      geoCaza(),
      materialBlindaje(),
      CFG.caza.max,
    );
    this.mallaCazas.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mallaCazas.frustumCulled = false;
    this.mallaCazas.count = 0;
    escena.add(this.mallaCazas);

    /** Pool fijo de cazas (los muertos se reutilizan en la siguiente oleada). */
    this.cazas = [];
    for (let i = 0; i < CFG.caza.max; i++) {
      this.cazas.push({
        vivo: false,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        vida: 0,
        rapidez: 0,
        estado: PERSEGUIR,
        temporizador: 0,
        desvio: new THREE.Vector3(), // cada caza apunta a un punto algo distinto: no se apilan
        dirEvasion: new THREE.Vector3(),
        distRuptura: CFG.caza.distRuptura, // varía por caza: no rompen todos a la vez
        enfriamiento: 0,
        rafaga: 0,
        tRafaga: 0,
      });
    }
  }

  // === Estado de la partida ================================================

  reiniciar() {
    this.superficie = null;
    this.grupoCrucero.visible = true;
    for (const d of this._danables) {
      d.u.uNumDanos.value = 0; // casco como nuevo
      for (const hueco of d.u.uDanos.value) hueco.w = 0;
    }
    this._tPersecucion = 0;
    this._perseguidores = 0;
    for (const m of this._modulos) {
      m.vivo = true;
      m.vida = m.vidaMax;
      m.malla.visible = true;
      if (m.tipo === 'torreta') {
        // Reposo: cañón apuntando hacia fuera del casco.
        _m.lookAt(m.normal, CERO, _v.set(1, 0, 0));
        m.malla.quaternion.setFromRotationMatrix(_m);
        m.enfriamiento = 1 + Math.random() * CFG.torreta.cadencia;
      }
    }
    for (const c of this.cazas) c.vivo = false;
    this.mallaCazas.count = 0;

    // Casco recompuesto.
    for (const s of this.secciones) {
      s.nodo.position.copy(s.centro);
      s.nodo.quaternion.identity();
      s.luces.visible = true;
    }
    this._matLuces.color.setScalar(1);
    FOCOS.forEach((f, i) => focos.uFocos.value[i].fromArray(f));
    this._estelas.visible = true;
    this._campos.visible = true;

    // Barrera a plena potencia.
    this.escudoActivo = true;
    this.puente.radio = BARRERA_COLISION; // mientras hay barrera, los disparos chocan con ella
    this.barrera.visible = true;
    this.barrera.scale.copy(BARRERA_RADIOS);
    this._fuerzaBarrera = 1;
    this._colapso = 0;
    this._matBarrera.uniforms.uInestable.value = 0;
    for (const o of this._ondas) o.w = -100;

    this.muriendo = 0; // > 0 durante la agonía previa a la ruptura
    this.roto = false; // casco partido: ya no hay colisiones con él
    this.destruido = false;
    this._tRestos = 0;
    this._tChispa = 0;
    this._tiempo = 0;

    this.oleada = 0;
    this._pausaOleada = 2; // la primera oleada sale casi de inmediato
    this._cola = 0; // cazas pendientes de despegar
    this._tLanzamiento = 0;
    this._ladoHangar = 1;
  }

  /**
   * Blancos fijos del escenario actual: los módulos del crucero en órbita o
   * las torretas de tierra en la superficie. El radar y las armas leen esto.
   */
  get modulos() {
    return this.superficie ? this.superficie.torretas : this._modulos;
  }

  /**
   * Cambia de escenario. Con una superficie (planeta.js), el crucero se
   * oculta y queda "congelado": al volver a órbita sigue como lo dejaste.
   * @param {import('./planeta.js').Planeta|null} superficie null = órbita
   */
  irA(superficie) {
    this.superficie = superficie;
    this.grupoCrucero.visible = !superficie;
    for (const c of this.cazas) c.vivo = false;
    this.mallaCazas.count = 0;
    this._cola = 0;
    this._tPersecucion = CFG.planeta.cazas.primera;
    this._perseguidores = 0;
    if (superficie) focos.uFocoPotencia.value = 0;
    else this._pausaOleada = Math.max(this._pausaOleada, 4); // un respiro al volver
  }

  /** Fin de la guerra: los cazas que quedan estallan y no llegan más. */
  retirada() {
    for (const c of this.cazas) if (c.vivo) this._destruirCaza(c);
    this._tPersecucion = Infinity;
    this._cola = 0;
  }

  /** Módulos del crucero que quedan en pie (objetivos del HUD). */
  get objetivosRestantes() {
    let n = 0;
    for (const m of this._modulos) if (m.vivo) n++;
    return n;
  }

  get cazasVivos() {
    let n = 0;
    for (const c of this.cazas) if (c.vivo) n++;
    return n;
  }

  // === Daño ================================================================

  danarCaza(caza, dano) {
    caza.vida -= dano;
    if (caza.vida <= 0) {
      this._destruirCaza(caza);
    } else if (caza.estado !== EVADIR && Math.random() < 0.5) {
      this._iniciarEvasion(caza); // al recibir fuego, a veces rompe y esquiva
    }
  }

  _destruirCaza(caza) {
    caza.vivo = false;
    this.efectos.explosion(caza.pos, 1);
    this.alEvento('explosion', caza.pos, 1);
  }

  /**
   * @param {object} mod módulo impactado
   * @param {number} dano
   * @param {THREE.Vector3} [punto] punto de impacto en el mundo (para la onda de la barrera)
   * @returns {boolean} true si el daño se aplicó; false si lo absorbió la barrera.
   */
  danarModulo(mod, dano, punto) {
    if (this.superficie) return this.superficie.danarTorreta(mod, dano);
    if (mod.tipo === 'puente' && this.escudoActivo) {
      if (punto) this._ondaEnBarrera(punto);
      this.alEvento('puenteBlindado');
      return false;
    }
    mod.vida -= dano;

    // Daño visible: un mordisco en la pieza, entre el punto de impacto (que
    // está en la esfera de colisión, más grande que la malla) y su centro.
    if (punto && mod.dano) {
      const f = mod.tipo === 'generador' ? 0.62 : 0.5;
      _v.copy(punto).sub(mod.pos).multiplyScalar(f).add(mod.pos);
      this._abrirBoquete(mod.dano, _v, mod.dano.max * 0.55);
      this._metralla(_v, mod.tipo === 'torreta' ? 0.5 : 0.9);
    }
    if (mod.vida > 0) return true;

    mod.vivo = false;
    mod.malla.visible = false;
    const nivel = mod.tipo === 'torreta' ? 2 : 3;
    this.efectos.explosion(mod.pos, nivel);
    this.alEvento('explosion', mod.pos, nivel);

    if (mod.tipo === 'generador') {
      let quedan = 0;
      for (const m of this._modulos) if (m.tipo === 'generador' && m.vivo) quedan++;
      if (quedan === 0) {
        this.escudoActivo = false;
        this.puente.radio = CFG.puente.radio;
        this._colapso = 0.9; // la barrera estalla hacia fuera y se apaga
        this.alEvento('escudosCaidos', this.puente.pos);
      } else {
        this.alEvento('generadorCaido', quedan);
      }
      // El crucero responde a cada generador perdido con cazas de refuerzo.
      this._pedirCazas(CFG.oleadas.refuerzo, true);
    } else if (mod.tipo === 'puente') {
      this.muriendo = DURACION_AGONIA;
      this._cola = 0; // sin puente no hay más despegues
      this.alEvento('agonia');
    }
    return true;
  }

  /** Registra un impacto absorbido para que el shader dibuje su onda. */
  _ondaEnBarrera(punto) {
    const o = this._ondas[this._ondaCursor];
    this._ondaCursor = (this._ondaCursor + 1) % MAX_ONDAS;
    // Del mundo a la esfera unidad de la barrera.
    _v.copy(punto).sub(this.barrera.position).divide(BARRERA_RADIOS).normalize();
    o.set(_v.x, _v.y, _v.z, this._tiempo);
  }

  // === Colisiones con el casco =============================================

  /** ¿El punto está dentro de alguna caja del casco? */
  /**
   * @param {THREE.Vector3} p punto a comprobar
   * @param {THREE.Vector3} [origen] punto anterior del proyectil (fuera del casco):
   *        si se da, el impacto abre un boquete donde el disparo entra en el blindaje.
   */
  puntoEnCasco(p, origen) {
    if (this.superficie) return this.superficie.impacto(p); // en tierra, el "casco" es el suelo, y se rompe
    if (this.roto) return false;
    for (let i = 0; i < this.cajas.length; i++) {
      const caja = this.cajas[i];
      if (!caja.containsPoint(p)) continue;
      if (origen) {
        // Bisección entre el punto de fuera y el de dentro: da la superficie con ~0,5 m de error.
        _obj.copy(origen);
        _dir.copy(p);
        for (let k = 0; k < 5; k++) {
          _v.addVectors(_obj, _dir).multiplyScalar(0.5);
          if (caja.containsPoint(_v)) _dir.copy(_v);
          else _obj.copy(_v);
        }
        const seccion = this.secciones[_dir.x >= 0 ? 0 : 1];
        this._abrirBoquete(seccion.dano, _dir, 3.4);
        this._metralla(_obj, 0.7);
      }
      return true;
    }
    return false;
  }

  /**
   * Evita que el jugador atraviese el crucero: lo empuja fuera por la cara
   * más cercana y aplica daño continuo mientras roza.
   * @returns {boolean} true si hay contacto este frame
   */
  colisionJugador(jugador, dt) {
    if (this.superficie) return this.superficie.colisionJugador(jugador);
    if (this.roto) return false; // los restos a la deriva no colisionan
    const r = CFG.jugador.radio;
    const p = jugador.pos;
    for (let i = 0; i < this.cajas.length; i++) {
      const { min, max } = this.cajas[i];
      if (
        p.x < min.x - r || p.x > max.x + r ||
        p.y < min.y - r || p.y > max.y + r ||
        p.z < min.z - r || p.z > max.z + r
      ) continue;

      // Penetración por cada cara; se sale por la menor.
      const dx0 = p.x - (min.x - r), dx1 = max.x + r - p.x;
      const dy0 = p.y - (min.y - r), dy1 = max.y + r - p.y;
      const dz0 = p.z - (min.z - r), dz1 = max.z + r - p.z;
      const menor = Math.min(dx0, dx1, dy0, dy1, dz0, dz1);
      if (menor === dx0) p.x = min.x - r;
      else if (menor === dx1) p.x = max.x + r;
      else if (menor === dy0) p.y = min.y - r;
      else if (menor === dy1) p.y = max.y + r;
      else if (menor === dz0) p.z = min.z - r;
      else p.z = max.z + r;

      jugador.recibirImpacto(45 * dt, true);
      return true;
    }
    return false;
  }

  // === Actualización =======================================================

  actualizar(dt, jugador) {
    this._tiempo += dt;

    // En la superficie solo existen los cazas que te han seguido.
    if (this.superficie) {
      this._actualizarPersecucion(dt, jugador);
      this._actualizarCazas(dt, jugador);
      return;
    }

    // Latido de los generadores.
    const latido = 0.8 + 0.5 * Math.sin(this._tiempo * 4);
    for (const m of this._matsGenerador) m.emissiveIntensity = latido * 0.55;
    this._actualizarBarrera(dt);
    this._resplandores(latido);

    // Animación de motores, campos de hangar y radar. Durante la agonía
    // flaquean junto con las luces del casco.
    const energia = this._matLuces.color.r;
    this._matEstela.uniforms.uTiempo.value = this._tiempo;
    this._matEstela.uniforms.uPotencia.value = energia;
    this._matCampo.uniforms.uTiempo.value = this._tiempo;
    this._matCampo.uniforms.uPotencia.value = energia;
    if (!this.roto) this._radar.rotation.y += dt * 0.9;
    // Focos de la panza: se apagan del todo cuando el casco se parte.
    focos.uFocoPotencia.value = this.roto ? 0 : CFG.graficos.focosPotencia * energia;

    if (this.muriendo > 0) {
      this._agonia(dt);
    } else if (this.roto) {
      this._actualizarRestos(dt);
    } else {
      this._actualizarTorretas(dt, jugador);
      this._actualizarOleadas(dt, jugador);
    }

    this._actualizarCazas(dt, jugador);
  }

  /** Halos luminosos de este frame: toberas del crucero y generadores. */
  _resplandores(latido) {
    const fx = this.efectos;
    if (!this.roto) {
      // Las toberas flaquean junto con las luces durante la agonía.
      const f = this._matLuces.color.r * (0.9 + 0.1 * Math.sin(this._tiempo * 31));
      for (let i = 0; i < 3; i++) {
        _v.set(-333, 0, (i - 1) * 38);
        fx.resplandor(_v, 95, 0.2 * f, 0.5 * f, 1.0 * f);
        fx.resplandor(_v, 34, 0.7 * f, 0.9 * f, 1.0 * f);
      }
    }
    if (!this.roto) {
      const f = this._matLuces.color.r;
      // Propulsores auxiliares.
      for (let i = 0; i < 4; i++) {
        _v.set(-330, i < 2 ? 22 : -22, i % 2 ? 54 : -54);
        fx.resplandor(_v, 30, 0.2 * f, 0.5 * f, 1.0 * f);
      }
      // Luz que se escapa de los hangares.
      for (let i = 0; i < 2; i++) {
        _v.set(50, -5, i ? 61 : -61);
        fx.resplandor(_v, 44, 0.07 * f, 0.12 * f, 0.2 * f);
      }
      // Bombillas de los focos de la panza.
      if (CFG.graficos.focos) {
        for (let i = 0; i < FOCOS.length; i++) {
          _v.fromArray(FOCOS[i]);
          _v.y += 0.6;
          fx.resplandor(_v, 9, 0.8 * f, 0.9 * f, 1.0 * f);
        }
      }
      // Balizas de navegación: roja a babor, verde a estribor, fijas...
      _v.set(120, 0, -62);
      fx.resplandor(_v, 7, 1.0 * f, 0.08 * f, 0.05 * f);
      _v.set(120, 0, 62);
      fx.resplandor(_v, 7, 0.08 * f, 1.0 * f, 0.2 * f);
      // ...y estroboscópicas blancas en proa y en lo alto del mástil.
      const flash = this._tiempo % 1.6 < 0.09 ? f : 0;
      if (flash > 0) {
        _v.set(472, -6, 0);
        fx.resplandor(_v, 16, flash, flash, flash);
        _v.set(-285, 88, 0);
        fx.resplandor(_v, 16, flash, flash, flash);
      }
      if ((this._tiempo + 0.8) % 1.6 < 0.09) {
        _v.set(392, 44, 0);
        fx.resplandor(_v, 12, f, 0.15 * f, 0.1 * f);
      }
    }
    for (let i = 0; i < this._modulos.length; i++) {
      const m = this._modulos[i];
      if (m.tipo === 'generador' && m.vivo) {
        fx.resplandor(m.pos, 46, 0.03 * latido, 0.16 * latido, 0.3 * latido);
      }
    }
  }

  // --- Barrera -------------------------------------------------------------

  _actualizarBarrera(dt) {
    if (!this.barrera.visible) return;
    const u = this._matBarrera.uniforms;
    u.uTiempo.value = this._tiempo;

    if (this._colapso > 0) {
      // Colapso: un fogonazo, la burbuja se hincha y se desvanece.
      this._colapso -= dt;
      const f = Math.max(0, this._colapso / 0.9); // 1 -> 0
      this.barrera.scale.copy(BARRERA_RADIOS).multiplyScalar(1 + (1 - f) * 0.35);
      u.uFuerza.value = 2.2 * f * f;
      u.uInestable.value = 0;
      if (this._colapso <= 0) this.barrera.visible = false;
      return;
    }

    // Con un solo generador la barrera pierde intensidad y parpadea.
    let generadores = 0;
    for (const m of this._modulos) if (m.tipo === 'generador' && m.vivo) generadores++;
    const objetivo = generadores >= 2 ? 1 : 0.6;
    this._fuerzaBarrera += (objetivo - this._fuerzaBarrera) * Math.min(1, dt * 3);
    u.uFuerza.value = this._fuerzaBarrera;
    u.uInestable.value = generadores >= 2 ? 0 : 1;
  }

  // --- Destrucción del crucero ---------------------------------------------

  /** Punto aleatorio sobre el casco de una sección, en coordenadas de mundo. */
  _puntoEnSeccion(destino) {
    const s = this.secciones[Math.floor(Math.random() * this.secciones.length)];
    const c = s.cajas[Math.floor(Math.random() * 4)]; // las 4 primeras son las grandes
    destino.set(
      c[3] + (Math.random() - 0.5) * c[0],
      c[4] + (Math.random() - 0.5) * c[1] * 1.3,
      c[5] + (Math.random() - 0.5) * c[2] * 1.3,
    );
    // De coordenadas del crucero entero a las actuales de la sección (por si deriva).
    destino.sub(s.centro);
    return s.nodo.localToWorld(destino);
  }

  /** Agonía: explosiones cada vez más seguidas y luces que fallan. */
  _agonia(dt) {
    this.muriendo -= dt;
    const avance = 1 - Math.max(0, this.muriendo) / DURACION_AGONIA; // 0 -> 1

    this._tChispa -= dt;
    if (this._tChispa <= 0) {
      this._tChispa = 0.3 - 0.22 * avance; // de una cada 0,3 s a una cada 0,08 s
      this._puntoEnSeccion(_v);
      const nivel = Math.random() < 0.2 + 0.3 * avance ? 3 : 2;
      this.efectos.explosion(_v, nivel);
      this.alEvento('explosion', _v, nivel);
    }

    // Las luces parpadean cada vez más y acaban casi apagadas.
    const parpadeo = Math.random() < avance * 0.6 ? 0.15 : 1;
    this._matLuces.color.setScalar(parpadeo * (1 - 0.7 * avance));

    if (this.muriendo <= 0) this._romper();
  }

  /** El casco se parte en dos y cada mitad queda a la deriva. */
  _romper() {
    this.muriendo = 0;
    this.roto = true;
    this.destruido = true;
    this._tRestos = 9; // segundos de explosiones secundarias sobre los restos

    for (const s of this.secciones) s.luces.visible = false;
    this._estelas.visible = false; // motores y campos se apagan al partirse
    this._campos.visible = false;

    // Gran estallido en la zona de fractura.
    _v.set(0, 10, 0);
    this.efectos.onda(_v, 420);
    for (let i = 0; i < 4; i++) {
      _obj.set((Math.random() - 0.5) * 120, (Math.random() - 0.5) * 50, (Math.random() - 0.5) * 100);
      this.efectos.explosion(_obj, 3);
    }
    this.alEvento('ruptura', _v);

    // Todo lo que quedaba en pie cae con la nave.
    for (const c of this.cazas) if (c.vivo) this._destruirCaza(c);
    for (const m of this._modulos) {
      if (!m.vivo) continue;
      m.vivo = false;
      m.malla.visible = false;
      this.efectos.explosion(m.pos, 2);
    }
    this.barrera.visible = false;
  }

  _actualizarRestos(dt) {
    for (const s of this.secciones) {
      s.nodo.position.addScaledVector(s.deriva, dt);
      s.nodo.rotateX(s.giro.x * dt);
      s.nodo.rotateY(s.giro.y * dt);
      s.nodo.rotateZ(s.giro.z * dt);
    }

    if (this._tRestos <= 0) return;
    this._tRestos -= dt;
    this._tChispa -= dt;
    if (this._tChispa <= 0) {
      this._tChispa = 0.25 + Math.random() * 0.5;
      this.grupoCrucero.updateMatrixWorld(true); // las secciones se acaban de mover
      this._puntoEnSeccion(_v);
      this.efectos.explosion(_v, 2);
      this.alEvento('explosion', _v, 2);
    }
  }

  // --- Torretas ------------------------------------------------------------

  _actualizarTorretas(dt, jugador) {
    const T = CFG.torreta;
    // Sin escudos, el crucero se defiende a la desesperada: más cadencia.
    const cadencia = T.cadencia * (this.escudoActivo ? 1 : T.factorSinEscudo);

    for (let i = 0; i < this._modulos.length; i++) {
      const t = this._modulos[i];
      if (t.tipo !== 'torreta' || !t.vivo) continue;
      t.enfriamiento -= dt;

      // Predicción parcial: apunta a donde estará el jugador, pero no del todo.
      const dist = t.pos.distanceTo(jugador.pos);
      const tiempoVuelo = dist / T.rapidezBala;
      _obj.copy(jugador.pos).addScaledVector(jugador.velocidad, tiempoVuelo * T.anticipo);
      _dir.subVectors(_obj, t.pos).normalize();

      // Fuera de alcance o tapado por el propio casco: se queda como está.
      if (dist > T.alcance || _dir.dot(t.normal) < 0.08 || !jugador.vivo) continue;

      // Giro limitado hacia el objetivo.
      _m.lookAt(_dir, CERO, t.normal);
      _q.setFromRotationMatrix(_m);
      t.malla.quaternion.rotateTowards(_q, T.giro * dt);

      // Dispara solo cuando el cañón está realmente alineado.
      _frente.set(0, 0, 1).applyQuaternion(t.malla.quaternion);
      if (t.enfriamiento <= 0 && _frente.dot(_dir) > 0.995) {
        t.enfriamiento = cadencia * (0.85 + Math.random() * 0.3);
        _boca.copy(t.pos).addScaledVector(_frente, 15);
        this.armas.disparar(
          _boca, _frente, T.rapidezBala, T.dano, BANDO_ENEMIGO, 'torreta',
          T.alcance / T.rapidezBala + 1.5,
        );
        this.alEvento('torreta', t.pos);
      }
    }
  }

  // --- Oleadas -------------------------------------------------------------

  /**
   * Pone cazas en la cola de despegue, respetando el máximo simultáneo.
   * @returns {number} cuántos se han encolado realmente
   */
  _pedirCazas(cantidad, esRefuerzo) {
    const libres = CFG.oleadas.maxVivos - this.cazasVivos - this._cola;
    const n = Math.max(0, Math.min(cantidad, libres));
    if (n === 0) return 0;
    this._cola += n;
    if (esRefuerzo) this.alEvento('refuerzos', n);
    return n;
  }

  _actualizarOleadas(dt, jugador) {
    const O = CFG.oleadas;

    // Despegues: de uno en uno, por el costado del crucero que da al jugador.
    if (this._cola > 0) {
      this._tLanzamiento -= dt;
      if (this._tLanzamiento <= 0) {
        this._tLanzamiento = O.intervaloDespegue;
        this._ladoHangar = jugador.pos.z >= 0 ? 1 : -1;
        this._despegar();
        this._cola--;
      }
      return;
    }

    // Siguiente oleada cuando no queda ningún caza en el aire.
    if (this.cazasVivos > 0) return;
    this._pausaOleada -= dt;
    if (this._pausaOleada > 0) return;

    const cantidad = Math.min(O.inicial + this.oleada * O.incremento, O.maxPorOleada);
    this.oleada++;
    // Cada oleada llega un poco antes que la anterior.
    this._pausaOleada = Math.max(O.pausaMin, O.pausa - this.oleada * 0.7);
    const lanzados = this._pedirCazas(cantidad, false);
    this.alEvento('oleada', this.oleada, lanzados);
  }

  /** Activa un caza del pool en la boca del hangar. */
  _despegar() {
    const K = CFG.caza;
    for (const c of this.cazas) {
      if (c.vivo) continue;
      const lado = this._ladoHangar;
      c.vivo = true;
      c.vida = K.vida;
      c.rapidez = K.rapidezMin + Math.random() * (K.rapidezMax - K.rapidezMin);
      // Sale pegado al costado; la lógica de evitar el casco lo aleja de él.
      c.pos.set(28 + Math.random() * 44, -10 + Math.random() * 9, lado * 62); // boca del hangar
      _m.lookAt(_v.set(0, 0, lado), CERO, _arriba.set(0, 1, 0));
      c.quat.setFromRotationMatrix(_m);
      c.estado = PERSEGUIR;
      c.temporizador = 0;
      c.desvio.randomDirection().multiplyScalar(12 + Math.random() * 18);
      c.distRuptura = K.distRuptura * (0.7 + Math.random() * 0.9);
      c.enfriamiento = 1.5 + Math.random() * 2;
      c.rafaga = 0;
      return;
    }
  }

  /**
   * En la superficie no hay hangar: los cazas entran desde arriba y por
   * detrás, como si hubieran saltado tras de ti.
   */
  _actualizarPersecucion(dt, jugador) {
    const Z = CFG.planeta.cazas;
    if (!jugador.vivo) return;
    this._tPersecucion -= dt;
    if (this._tPersecucion > 0 || this.cazasVivos >= Z.max) return;

    // La primera vez llega una pareja; después, de uno en uno.
    const cantidad = this._perseguidores === 0 ? 2 : 1;
    const K = CFG.caza;
    let creados = 0;
    for (const c of this.cazas) {
      if (c.vivo || creados >= cantidad) continue;
      c.vivo = true;
      c.vida = K.vida;
      c.rapidez = K.rapidezMax + 25; // llegan lanzados; ya frenarán al maniobrar
      c.pos.copy(jugador.pos).addScaledVector(jugador.adelante, -620);
      c.pos.x += (Math.random() - 0.5) * 320;
      c.pos.z += (Math.random() - 0.5) * 320;
      c.pos.y = Math.max(c.pos.y + 220, this.superficie.altura(c.pos.x, c.pos.z) + 240);
      _m.lookAt(_v.subVectors(jugador.pos, c.pos).normalize(), CERO, _arriba.set(0, 1, 0));
      c.quat.setFromRotationMatrix(_m);
      c.estado = PERSEGUIR;
      c.temporizador = 0;
      c.desvio.randomDirection().multiplyScalar(12 + Math.random() * 18);
      c.distRuptura = K.distRuptura * (0.7 + Math.random() * 0.9);
      c.enfriamiento = 2 + Math.random() * 2;
      c.rafaga = 0;
      creados++;
    }
    this._perseguidores += creados;
    this._tPersecucion = Z.intervalo;
    if (creados > 0) this.alEvento('perseguidores', creados);
  }

  // --- Cazas ---------------------------------------------------------------

  _iniciarEvasion(c) {
    c.estado = EVADIR;
    c.temporizador = 1.2 + Math.random() * 1.0;
    // Dirección lateral aleatoria, perpendicular al rumbo actual.
    _frente.set(0, 0, 1).applyQuaternion(c.quat);
    c.dirEvasion.randomDirection().cross(_frente);
    if (c.dirEvasion.lengthSq() < 0.01) c.dirEvasion.set(0, 1, 0);
    c.dirEvasion.normalize().addScaledVector(_frente, 0.35).normalize();
  }

  _actualizarCazas(dt, jugador) {
    const K = CFG.caza;
    const matrices = this.mallaCazas.instanceMatrix.array;
    let k = 0;

    for (let i = 0; i < this.cazas.length; i++) {
      const c = this.cazas[i];
      if (!c.vivo) continue;

      _aJugador.subVectors(jugador.pos, c.pos);
      const dist = _aJugador.length();
      _frente.set(0, 0, 1).applyQuaternion(c.quat);

      // Punto de intercepción: donde estará el jugador cuando llegue el láser.
      _obj.copy(jugador.pos).addScaledVector(jugador.velocidad, dist / K.laserRapidez);
      _dir.subVectors(_obj, c.pos).normalize();

      // --- Máquina de estados: decide la dirección deseada -----------------
      switch (c.estado) {
        case PERSEGUIR:
        case ATACAR: {
          _deseo.copy(_obj).add(c.desvio).sub(c.pos).normalize();
          c.estado = dist < K.distAtaque ? ATACAR : PERSEGUIR;
          if (dist < c.distRuptura) this._iniciarEvasion(c);
          break;
        }
        case EVADIR: {
          _deseo.copy(c.dirEvasion);
          c.temporizador -= dt;
          if (c.temporizador <= 0) {
            c.estado = REAGRUPAR;
            c.temporizador = 2.5 + Math.random() * 2;
          }
          break;
        }
        default: {
          // REAGRUPAR: se aleja del jugador siguiendo la curva que ya llevaba.
          _deseo.copy(_aJugador).multiplyScalar(-1 / Math.max(dist, 1));
          _deseo.addScaledVector(c.dirEvasion, 0.6).normalize();
          c.temporizador -= dt;
          if (c.temporizador <= 0 || dist > 480) c.estado = PERSEGUIR;
          break;
        }
      }

      // --- Evitar el crucero: empuje hacia fuera si entra en su volumen ----
      const p = c.pos;
      if (this.superficie) {
        // Evitar el terreno: mira el suelo bajo el morro y un poco por delante.
        const suelo = Math.max(
          this.superficie.altura(p.x, p.z),
          this.superficie.altura(p.x + _frente.x * 90, p.z + _frente.z * 90),
          this.superficie.altura(p.x + _frente.x * 200, p.z + _frente.z * 200),
        );
        const margen = p.y - suelo;
        if (margen < 70) {
          _deseo.y += (70 - margen) / 22;
          _deseo.normalize();
        }
        if (margen < 8) p.y = suelo + 8; // último recurso: nunca atraviesan el suelo
        // Recuperan su velocidad normal poco a poco tras la llegada.
        if (c.rapidez > K.rapidezMax) c.rapidez -= 6 * dt;
      } else if (
        !this.roto &&
        Math.abs(p.x) < ZONA_CRUCERO.x &&
        Math.abs(p.y) < ZONA_CRUCERO.y &&
        Math.abs(p.z) < ZONA_CRUCERO.z
      ) {
        // Sale por el eje (vertical o lateral) del que esté más cerca del borde.
        const fy = Math.abs(p.y) / ZONA_CRUCERO.y;
        const fz = Math.abs(p.z) / ZONA_CRUCERO.z;
        if (fy > fz) _deseo.y += (p.y >= 0 ? 1 : -1) * 2.5;
        else _deseo.z += (p.z >= 0 ? 1 : -1) * 2.5;
        _deseo.normalize();
      }

      // --- Giro suave: rotación limitada + alabeo hacia el interior del viraje
      _lateral.copy(_deseo).addScaledVector(_frente, -_deseo.dot(_frente));
      _arriba.set(0, 1, 0).addScaledVector(_lateral, 2).normalize();
      _m.lookAt(_deseo, CERO, _arriba);
      _q.setFromRotationMatrix(_m);
      c.quat.rotateTowards(_q, K.giro * dt);

      // --- Avance (siempre hacia donde apunta el morro) --------------------
      _frente.set(0, 0, 1).applyQuaternion(c.quat);
      c.pos.addScaledVector(_frente, c.rapidez * dt);

      // --- Disparo en ráfagas cuando tiene al jugador en el cono -----------
      if (c.rafaga > 0) {
        c.tRafaga -= dt;
        if (c.tRafaga <= 0) {
          c.tRafaga = 0.13;
          c.rafaga--;
          // Pequeña dispersión: no son francotiradores.
          _v.randomDirection().multiplyScalar(0.018).add(_dir).normalize();
          _boca.copy(c.pos).addScaledVector(_frente, 5);
          this.armas.disparar(_boca, _v, K.laserRapidez, K.dano, BANDO_ENEMIGO, 'caza');
          this.alEvento('disparoCaza', c.pos);
        }
      } else {
        c.enfriamiento -= dt;
        const enCono = _frente.dot(_dir) > Math.cos(K.conoDisparo);
        if (
          c.enfriamiento <= 0 && c.estado === ATACAR && enCono &&
          jugador.vivo && this.muriendo === 0
        ) {
          c.rafaga = 3;
          c.tRafaga = 0;
          c.enfriamiento = 1.8 + Math.random() * 1.6;
        }
      }

      _m.compose(c.pos, c.quat, _uno);
      _m.toArray(matrices, k * 16);
      k++;

      // Estela del motor: lo que delata a un caza lejano contra el fondo negro.
      _boca.copy(c.pos).addScaledVector(_frente, -5.4);
      this.efectos.resplandor(_boca, 7, 1.0, 0.42, 0.14);
      this.efectos.resplandor(_boca, 2.6, 1.0, 0.85, 0.6);
    }

    this.mallaCazas.count = k;
    if (k > 0) this.mallaCazas.instanceMatrix.needsUpdate = true;
  }
}
