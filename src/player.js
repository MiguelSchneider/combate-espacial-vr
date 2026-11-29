// ---------------------------------------------------------------------------
// player.js — Nave del jugador: cabina procedural, modelo de vuelo y daño.
//
// Jerarquía:
//   nave (Group, se mueve por el mundo)
//   ├── cabina (1 malla fusionada: referencia visual fija -> confort en VR)
//   └── rigCamara (Group) ── cámara XR + mandos
//
// El origen local de la nave es el PUNTO DE VISTA del piloto; el morro apunta
// hacia -Z. `recentrar()` desplaza el rig para que la cabeza real del usuario
// coincida con ese punto, esté sentado o de pie.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';
import { caja, cilindro, esfera, viga, colorear, fusionar } from './geom.js';
import { materialBlindaje, materialLuz } from './materiales.js';
import { texturaConsola, texturaPantalla } from './texturas.js';

const C = CFG.jugador;

const EJE_Y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _euler = new THREE.Euler();

// Bocas de los cuatro cañones en coordenadas locales (dos por ala).
// Orden: interior izq, interior der, exterior izq, exterior der.
const BOCAS = [
  new THREE.Vector3(-1.9, -0.78, -2.9),
  new THREE.Vector3(1.9, -0.78, -2.9),
  new THREE.Vector3(-3.6, -0.8, -2.3),
  new THREE.Vector3(3.6, -0.8, -2.3),
];

// Inclinación de los tres instrumentos del HUD (la misma que usa hud.js) y
// vector normal a sus pantallas: sirven para montar cada carcasa justo detrás.
const INCL = -0.6;
const N_Y = Math.sin(-INCL);
const N_Z = Math.cos(-INCL);

/**
 * Construye la cabina y el exterior visible de la nave en una sola geometría.
 * Es lo que el jugador tiene a medio metro de la cara durante toda la partida,
 * así que concentra mucho detalle pequeño.
 *
 * Regla del salpicadero: NADA puede cruzarse por delante de las pantallas del
 * HUD. El cuerpo queda por debajo de su borde inferior (y = -0,55) y cada
 * instrumento va en su propia carcasa con soporte, como un monitor.
 */
function crearGeometriaCabina() {
  const GRIS = 0x8a95a3;
  const GRIS_CLARO = 0xaab4c0;
  const OSCURO = 0x2a2f37;
  const PANEL = 0x3d444e;
  const NEGRO = 0x14171b;
  const ACENTO = 0xd9772b;
  const p = [];

  // --- Suelo y estructura ---
  p.push(caja(1.8, 0.05, 2.4, 0, -1.15, -0.2, OSCURO)); // suelo
  for (let z = -1.2; z <= 0.8; z += 0.2) p.push(caja(1.5, 0.012, 0.03, 0, -1.12, z, NEGRO)); // rejilla
  for (const x of [-0.5, 0, 0.5]) p.push(caja(0.03, 0.014, 2.2, x, -1.118, -0.2, NEGRO));
  for (const lado of [-1, 1]) {
    p.push(caja(0.06, 0.8, 2.2, lado * 0.9, -0.75, -0.1, GRIS)); // pared bajo la carlinga
    for (let z = -0.9; z <= 0.8; z += 0.3) p.push(caja(0.03, 0.74, 0.04, lado * 0.865, -0.75, z, PANEL)); // costillas
    // Mazos de cables y tuberías a lo largo de la pared.
    p.push(cilindro(0.014, 0.014, 2.1, 6, lado * 0.855, -0.52, -0.1, NEGRO, Math.PI / 2));
    p.push(cilindro(0.01, 0.01, 2.1, 6, lado * 0.855, -0.555, -0.1, ACENTO, Math.PI / 2));
    p.push(cilindro(0.02, 0.02, 2.1, 6, lado * 0.85, -0.98, -0.1, OSCURO, Math.PI / 2));
    for (let z = -0.8; z <= 0.7; z += 0.5) p.push(caja(0.03, 0.09, 0.05, lado * 0.85, -0.54, z, GRIS_CLARO)); // abrazaderas
    // Cajas de equipos atornilladas a la pared.
    p.push(caja(0.07, 0.2, 0.3, lado * 0.84, -0.8, 0.45, PANEL));
    p.push(caja(0.06, 0.12, 0.2, lado * 0.845, -0.82, -0.75, OSCURO));
    p.push(cilindro(0.045, 0.045, 0.24, 10, lado * 0.82, -0.88, 0.72, lado > 0 ? 0xa3352b : GRIS_CLARO)); // botella
    p.push(caja(0.02, 0.02, 0.26, lado * 0.84, -0.44, 0.55, GRIS_CLARO)); // asidero
  }
  // Mamparo trasero con paneles y refuerzos.
  p.push(caja(1.8, 1.9, 0.1, 0, -0.2, 0.95, GRIS));
  p.push(caja(1.2, 0.5, 0.04, 0, 0.3, 0.9, PANEL));
  for (const x of [-0.7, -0.35, 0.35, 0.7]) p.push(caja(0.04, 1.7, 0.03, x, -0.25, 0.89, OSCURO));
  p.push(caja(0.5, 0.3, 0.05, -0.55, -0.3, 0.89, NEGRO));
  p.push(caja(0.5, 0.3, 0.05, 0.55, -0.3, 0.89, NEGRO));
  // Asiento: respaldo con orejeras, reposacabezas y reposabrazos.
  p.push(caja(0.5, 0.9, 0.06, 0, -0.5, 0.42, NEGRO));
  for (const lado of [-1, 1]) {
    p.push(caja(0.06, 0.8, 0.14, lado * 0.27, -0.5, 0.37, OSCURO));
    p.push(caja(0.07, 0.05, 0.5, lado * 0.31, -0.62, 0.15, PANEL));
    p.push(caja(0.05, 0.4, 0.05, lado * 0.31, -0.84, -0.05, OSCURO));
  }
  p.push(caja(0.34, 0.2, 0.08, 0, 0.02, 0.44, NEGRO));
  p.push(caja(0.4, 0.04, 0.03, 0, -0.1, 0.41, ACENTO));

  // --- Salpicadero: cuerpo bajo, por debajo de todas las pantallas ---
  p.push(caja(1.72, 0.32, 0.72, 0, -0.71, -0.86, PANEL)); // cuerpo (cara superior en y = -0,55)
  p.push(caja(1.72, 0.05, 0.09, 0, -0.565, -0.5, OSCURO, 0.7)); // canto redondeado hacia el piloto
  p.push(caja(1.5, 0.07, 0.24, 0, -0.515, -1.08, OSCURO)); // capó trasero
  for (let x = -0.66; x <= 0.67; x += 0.12) p.push(caja(0.07, 0.012, 0.16, x, -0.478, -1.08, NEGRO)); // rejillas del capó

  // Carcasa + soporte de un instrumento del HUD cuyo centro de pantalla es (cx, cy, cz).
  const monitor = (cx, cy, cz, ancho, alto) => {
    const d = 0.022; // la carcasa queda 2 cm por detrás del plano de la pantalla
    p.push(caja(ancho + 0.045, alto + 0.045, 0.03, cx, cy - N_Y * d, cz - N_Z * d, NEGRO, INCL));
    p.push(caja(ancho + 0.07, 0.02, 0.05, cx, cy - N_Y * d + 0.53 * alto * N_Z, cz - N_Z * d - 0.53 * alto * N_Y, GRIS, INCL)); // visera propia
    p.push(caja(0.07, 0.2, 0.05, cx, -0.5, cz - 0.07, OSCURO)); // pie
    p.push(caja(0.16, 0.02, 0.1, cx, -0.545, cz - 0.07, GRIS)); // base
  };
  monitor(0, -0.403, -0.695, 0.62, 0.31); // panel de datos
  monitor(-0.52, -0.403, -0.695, 0.36, 0.18); // barras de escudo y casco

  // Peana del radar esférico (su centro está en y = -0,265).
  p.push(cilindro(0.035, 0.05, 0.17, 12, 0.5, -0.465, -0.78, OSCURO));
  p.push(cilindro(0.085, 0.07, 0.03, 16, 0.5, -0.375, -0.78, GRIS_CLARO));
  p.push(cilindro(0.1, 0.11, 0.02, 16, 0.5, -0.545, -0.78, GRIS));

  // Mandos sobre la cara superior: giratorios, interruptores y palancas pequeñas.
  for (let x = -0.78; x <= 0.79; x += 0.07) {
    if (Math.abs(x) < 0.34 || (x > -0.72 && x < -0.32)) continue; // delante de los monitores, despejado
    p.push(cilindro(0.013, 0.016, 0.022, 10, x, -0.54, -0.58, GRIS_CLARO));
  }
  for (let x = -0.3; x <= 0.31; x += 0.05) {
    p.push(caja(0.012, 0.03, 0.012, x, -0.535, -0.545, x > 0.12 ? ACENTO : GRIS_CLARO, 0.35)); // interruptores
    p.push(caja(0.03, 0.006, 0.03, x, -0.548, -0.545, NEGRO));
  }

  // Pedestal central entre las rodillas (la botonera luminosa va en otra malla).
  p.push(caja(0.3, 0.5, 0.52, 0, -0.9, -0.3, PANEL));
  p.push(caja(0.32, 0.02, 0.54, 0, -0.655, -0.3, OSCURO));
  p.push(caja(0.03, 0.1, 0.03, -0.09, -0.6, -0.12, NEGRO, 0.3)); // palanca auxiliar
  p.push(cilindro(0.022, 0.022, 0.03, 10, -0.09, -0.545, -0.105, ACENTO));
  // Pedales.
  for (const lado of [-1, 1]) {
    p.push(caja(0.14, 0.02, 0.2, lado * 0.32, -1.05, -0.95, GRIS_CLARO, -0.5));
    p.push(caja(0.02, 0.2, 0.02, lado * 0.32, -1.02, -1.05, OSCURO));
  }

  // --- Consolas laterales (botoneras y pantallas luminosas en otras mallas) ---
  for (const lado of [-1, 1]) {
    p.push(caja(0.25, 0.3, 1.6, lado * 0.75, -0.6, -0.1, PANEL));
    p.push(caja(0.27, 0.02, 1.62, lado * 0.75, -0.455, -0.1, OSCURO)); // tapa
    p.push(caja(0.02, 0.05, 1.6, lado * 0.63, -0.44, -0.1, GRIS)); // reborde interior
    for (let z = -0.8; z <= 0.6; z += 0.35) p.push(caja(0.012, 0.26, 0.2, lado * 0.622, -0.6, z, OSCURO)); // registros
    // Soporte de la pantalla auxiliar, girada hacia el piloto.
    p.push(caja(0.04, 0.12, 0.04, lado * 0.74, -0.4, -0.78, OSCURO));
    p.push(caja(0.26, 0.19, 0.025, lado * 0.728, -0.313, -0.772, NEGRO, -0.35, lado * -0.5, 0));
  }
  // Palanca de vuelo (derecha) con empuñadura, y mando de gases (izquierda) con guía.
  p.push(cilindro(0.016, 0.02, 0.2, 10, 0.33, -0.6, -0.36, NEGRO, 0.22));
  p.push(caja(0.04, 0.09, 0.045, 0.33, -0.48, -0.385, NEGRO, 0.22));
  p.push(caja(0.048, 0.02, 0.05, 0.33, -0.44, -0.395, GRIS_CLARO, 0.22));
  p.push(caja(0.012, 0.012, 0.03, 0.33, -0.425, -0.41, ACENTO, 0.22)); // gatillo
  p.push(cilindro(0.05, 0.06, 0.03, 12, 0.33, -0.705, -0.34, PANEL));
  p.push(cilindro(0.035, 0.045, 0.05, 12, 0.33, -0.68, -0.345, NEGRO)); // fuelle
  p.push(caja(0.05, 0.012, 0.3, -0.63, -0.438, -0.25, NEGRO)); // guía de gases
  p.push(caja(0.03, 0.14, 0.03, -0.63, -0.37, -0.25, NEGRO, 0.35));
  p.push(caja(0.06, 0.04, 0.05, -0.63, -0.3, -0.275, ACENTO, 0.35));

  // --- Marcos de la carlinga (dejan libre la vista frontal) ---
  const g = 0.055;
  const A = [0.86, -0.36, -1.02], B = [0.48, 0.78, -0.1], C = [0.5, 0.72, 0.95];
  for (const lado of [-1, 1]) {
    const e = (v) => [v[0] * lado, v[1], v[2]];
    p.push(viga(e(A), e(B), g, GRIS)); // montante delantero
    p.push(viga(e(B), e(C), g, GRIS)); // larguero de techo
    p.push(viga([0.9 * lado, -0.36, -1.02], [0.9 * lado, -0.36, 0.95], g, GRIS)); // borde
    p.push(viga([0.9 * lado, -0.36, 0.25], [0.49 * lado, 0.75, 0.42], g * 0.8, GRIS)); // arco central
    p.push(viga([0.9 * lado, -0.36, 0.95], [0.5 * lado, 0.72, 0.95], g, GRIS)); // arco trasero
    // Junta de goma por dentro de cada montante: perfila el cristal.
    p.push(viga([0.845 * lado, -0.36, -1.0], [0.47 * lado, 0.765, -0.09], 0.02, NEGRO));
    // Cartelas en las uniones y tornillos a lo largo del montante.
    p.push(caja(0.09, 0.09, 0.09, B[0] * lado, B[1], B[2], OSCURO));
    p.push(caja(0.1, 0.07, 0.1, 0.88 * lado, -0.36, -1.02, OSCURO));
    p.push(caja(0.08, 0.08, 0.08, 0.49 * lado, 0.75, 0.42, OSCURO));
    for (let t = 0.1; t < 0.95; t += 0.14) {
      p.push(caja(0.018, 0.018, 0.018,
        (A[0] + (B[0] - A[0]) * t) * lado - lado * 0.03, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t, NEGRO));
    }
    for (let z = -0.9; z <= 0.9; z += 0.2) p.push(caja(0.016, 0.016, 0.016, 0.87 * lado, -0.33, z, NEGRO));
  }
  p.push(viga([-0.48, 0.78, -0.1], [0.48, 0.78, -0.1], g, GRIS)); // travesaño superior
  p.push(viga([-0.49, 0.75, 0.42], [0.49, 0.75, 0.42], g * 0.8, GRIS));
  // Consola de techo entre los largueros (su botonera va en otra malla).
  p.push(caja(0.6, 0.06, 0.46, 0, 0.745, 0.16, PANEL));
  p.push(caja(0.64, 0.02, 0.5, 0, 0.78, 0.16, OSCURO));
  p.push(caja(0.03, 0.03, 0.4, -0.2, 0.7, 0.16, GRIS_CLARO)); // asideros
  p.push(caja(0.03, 0.03, 0.4, 0.2, 0.7, 0.16, GRIS_CLARO));

  // --- Exterior visible desde dentro ---
  p.push(caja(1.1, 0.5, 3.6, 0, -1.2, -2.9, GRIS)); // morro
  p.push(caja(0.65, 0.36, 2.2, 0, -1.23, -5.6, GRIS_CLARO)); // punta del morro
  p.push(caja(0.85, 0.06, 3.0, 0, -0.93, -2.9, GRIS_CLARO)); // carenado superior
  p.push(caja(0.12, 0.03, 3.2, 0, -0.89, -3.0, ACENTO)); // franja central
  p.push(caja(0.3, 0.05, 0.4, -0.3, -0.92, -2.0, OSCURO)); // registros de mantenimiento
  p.push(caja(0.3, 0.05, 0.4, 0.3, -0.92, -3.4, OSCURO));
  for (let z = -1.6; z >= -4.4; z -= 0.7) p.push(caja(0.86, 0.012, 0.02, 0, -0.897, z, OSCURO)); // juntas de panel
  for (const lado of [-1, 1]) {
    p.push(caja(0.12, 0.2, 1.4, lado * 0.6, -1.08, -2.2, OSCURO)); // tomas de aire
    p.push(caja(0.05, 0.14, 0.6, lado * 0.25, -0.84, -4.2, GRIS)); // aletas de sensores
    p.push(esfera(0.07, 10, 8, lado * 0.2, -0.9, -5.2, NEGRO)); // cúpulas de sensores
  }
  p.push(cilindro(0.03, 0.03, 0.5, 6, 0, -1.2, -6.9, NEGRO, Math.PI / 2)); // sonda de proa
  p.push(cilindro(0.012, 0.012, 0.9, 6, 0, -1.2, -7.4, GRIS_CLARO, Math.PI / 2));

  // Alas en delta con ligero diedro, costillas, alerones y góndolas de motor.
  for (const lado of [-1, 1]) {
    const diedro = -0.03 * lado;
    p.push(caja(3.2, 0.12, 1.9, lado * 2.6, -0.88, -0.7, GRIS, 0, 0, diedro));
    p.push(caja(3.0, 0.03, 0.12, lado * 2.6, -0.81, -1.55, OSCURO, 0, 0, diedro)); // borde de ataque
    p.push(caja(2.2, 0.035, 0.3, lado * 2.8, -0.812, 0.05, PANEL, 0, 0, diedro)); // alerón
    for (let x = 1.4; x < 3.9; x += 0.42) {
      p.push(caja(0.03, 0.03, 1.7, lado * x, -0.805 + (x - 2.6) * 0.03, -0.7, PANEL));
    }
    p.push(caja(0.5, 0.14, 1.9, lado * 4.0, -0.84, -0.7, ACENTO, 0, 0, diedro));
    p.push(caja(0.1, 0.3, 1.2, lado * 4.26, -0.72, -0.5, GRIS)); // deriva de punta de ala
    // Góndola de motor junto al fuselaje, con su toma.
    p.push(cilindro(0.24, 0.28, 2.0, 14, lado * 1.25, -0.84, -0.7, GRIS_CLARO, Math.PI / 2));
    p.push(cilindro(0.29, 0.29, 0.12, 14, lado * 1.25, -0.84, -1.72, OSCURO, Math.PI / 2));
    p.push(cilindro(0.2, 0.2, 0.06, 14, lado * 1.25, -0.84, -1.76, NEGRO, Math.PI / 2));
  }
  // Cañones: carenado, tubo, anillos y freno de boca.
  for (const b of BOCAS) {
    p.push(caja(0.2, 0.16, 1.0, b.x, b.y, b.z + 2.4, PANEL));
    p.push(caja(0.24, 0.05, 0.6, b.x, b.y + 0.1, b.z + 2.4, OSCURO));
    p.push(cilindro(0.055, 0.075, 2.6, 10, b.x, b.y, b.z + 1.3, NEGRO, Math.PI / 2));
    p.push(cilindro(0.1, 0.1, 0.25, 10, b.x, b.y, b.z + 0.1, ACENTO, Math.PI / 2));
    for (const dz of [0.6, 0.9, 1.2, 1.5]) p.push(cilindro(0.082, 0.082, 0.06, 10, b.x, b.y, b.z + dz, GRIS_CLARO, Math.PI / 2));
  }

  // Textura de blindaje a escala de cabina: paneles de ~20 cm.
  return fusionar(p, 1.7);
}

/** Plano luminoso colocado y girado (para botoneras y pantallas). */
function planoLuz(ancho, alto, x, y, z, rx, ry) {
  const g = new THREE.PlaneGeometry(ancho, alto);
  g.rotateX(rx);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return colorear(g, 0xffffff);
}

/** Botoneras: consolas laterales, pedestal central y consola de techo (una malla). */
function crearBotoneras() {
  const partes = [];
  for (const lado of [-1, 1]) partes.push(planoLuz(0.2, 1.0, lado * 0.76, -0.4435, -0.05, -Math.PI / 2, 0));
  partes.push(planoLuz(0.24, 0.44, 0, -0.6435, -0.32, -Math.PI / 2, 0)); // pedestal
  partes.push(planoLuz(0.52, 0.4, 0, 0.7135, 0.16, Math.PI / 2, 0)); // techo (mira hacia abajo)
  return new THREE.Mesh(
    fusionar(partes),
    new THREE.MeshBasicMaterial({ map: texturaConsola(), toneMapped: false, color: 0xaaaaaa }),
  );
}

/** Pantallas auxiliares de las consolas laterales (una malla). */
function crearPantallas() {
  const partes = [];
  for (const lado of [-1, 1]) {
    // Centro y giro idénticos a los de su carcasa, adelantadas 1,6 cm.
    const g = new THREE.PlaneGeometry(0.23, 0.16);
    g.rotateY(lado * -0.5); // mismo orden de giros que `caja()`: primero Y, luego X
    g.rotateX(-0.35);
    g.translate(lado * 0.728 - lado * 0.0075, -0.313 + 0.0055, -0.772 + 0.013);
    partes.push(colorear(g, 0xffffff));
  }
  return new THREE.Mesh(
    fusionar(partes),
    new THREE.MeshBasicMaterial({ map: texturaPantalla(), toneMapped: false, color: 0xcccccc }),
  );
}

/** Tiras de LED, testigos y luces de posición: lo que hace que la cabina "esté encendida". */
function crearLucesCabina() {
  const CIAN = 0x4fd8ff, AMBAR = 0xffa23d, ROJO = 0xff3524, VERDE = 0x3dff6a, BLANCO = 0xf2f6ff;
  const p = [];
  for (const lado of [-1, 1]) {
    p.push(caja(0.008, 0.008, 1.8, lado * 0.866, -0.392, -0.05, CIAN)); // bajo el borde de la carlinga
    p.push(caja(0.006, 0.006, 1.5, lado * 0.618, -0.413, -0.1, AMBAR)); // canto de la consola
    p.push(caja(0.01, 0.006, 0.4, lado * 0.26, 0.713, 0.16, CIAN)); // consola de techo
    for (let z = -0.8; z <= 0.6; z += 0.35) p.push(caja(0.004, 0.012, 0.012, lado * 0.614, -0.5, z + 0.07, z > 0 ? VERDE : AMBAR)); // testigos
  }
  p.push(caja(1.6, 0.005, 0.004, 0, -0.6, -0.498, AMBAR)); // pegada al frente del salpicadero
  p.push(caja(0.3, 0.006, 0.006, 0, -0.66, -0.035, CIAN)); // pedestal
  // Fila de testigos sobre el capó.
  const colores = [VERDE, VERDE, AMBAR, VERDE, ROJO, VERDE, AMBAR, VERDE, VERDE, CIAN, VERDE, AMBAR];
  colores.forEach((c, i) => p.push(caja(0.014, 0.008, 0.014, -0.33 + i * 0.06, -0.476, -0.975, c)));
  // Luces de posición exteriores: roja a babor, verde a estribor, blanca en proa.
  p.push(caja(0.08, 0.06, 0.16, -4.27, -0.56, -0.5, ROJO));
  p.push(caja(0.08, 0.06, 0.16, 4.27, -0.56, -0.5, VERDE));
  p.push(caja(0.05, 0.05, 0.05, 0, -1.03, -6.6, BLANCO));
  return new THREE.Mesh(fusionar(p), materialLuz());
}

export class Jugador {
  /**
   * @param {THREE.Scene} escena
   * @param {THREE.Camera} camara
   */
  constructor(escena, camara) {
    this.camara = camara;

    this.nave = new THREE.Group();
    this.nave.name = 'nave-jugador';
    escena.add(this.nave);

    const cabina = new THREE.Mesh(crearGeometriaCabina(), materialBlindaje());
    cabina.frustumCulled = false; // siempre rodea a la cámara
    this.nave.add(cabina);
    for (const malla of [crearBotoneras(), crearPantallas(), crearLucesCabina()]) {
      malla.frustumCulled = false;
      this.nave.add(malla);
    }
    // Luz de ambiente de cabina: fría y de corto alcance, para que el interior
    // se lea también cuando el sol queda detrás.
    const luzCabina = new THREE.PointLight(0xa8d8ff, 0.9, 2.6, 1.6);
    luzCabina.position.set(0, 0.55, -0.15);
    this.nave.add(luzCabina);

    this.rigCamara = new THREE.Group();
    this.rigCamara.add(camara);
    this.nave.add(this.rigCamara);

    // Estado público (lo leen la IA enemiga, las armas y el HUD).
    this.pos = this.nave.position;
    this.velocidad = new THREE.Vector3();
    this.adelante = new THREE.Vector3(0, 0, -1);
    this.rapidez = C.rapidezCrucero;
    this.escudo = C.escudoMax;
    this.casco = C.cascoMax;
    this.vivo = true;

    /** Callback opcional: (cantidad, absorbidoPorEscudo) => void */
    this.alImpacto = null;

    this._vCab = 0;
    this._vAla = 0;
    this._vGui = 0;
    this._sinDano = 0;

    this.reiniciar();
  }

  reiniciar() {
    this.nave.position.fromArray(C.inicio);
    this.nave.quaternion.identity();
    this.rapidez = C.rapidezCrucero;
    this.escudo = C.escudoMax;
    this.casco = C.cascoMax;
    this.vivo = true;
    this._vCab = this._vAla = this._vGui = 0;
    this._sinDano = 0;
    this.adelante.set(0, 0, -1);
    this.velocidad.copy(this.adelante).multiplyScalar(this.rapidez);
    this.nave.updateMatrixWorld(true);
  }

  /**
   * Teletransporta la nave (hipersalto): nueva posición y rumbo, sin tocar
   * escudos ni casco. Los giros en curso se cancelan.
   * @param {number} guinada rumbo en radianes (0 = hacia -Z)
   * @param {number} cabeceo inclinación del morro (negativo = hacia abajo)
   */
  situar(x, y, z, guinada = 0, cabeceo = 0) {
    this.nave.position.set(x, y, z);
    this.nave.rotation.set(cabeceo, guinada, 0, 'YXZ');
    this._vCab = this._vAla = this._vGui = 0;
    this.adelante.set(0, 0, -1).applyQuaternion(this.nave.quaternion);
    this.velocidad.copy(this.adelante).multiplyScalar(this.rapidez);
    this.nave.updateMatrixWorld(true);
  }

  /**
   * Avanza el modelo de vuelo.
   * @param {number} dt
   * @param {import('./input.js').Entrada|null} entrada null = sin control (nave a la deriva)
   */
  actualizar(dt, entrada) {
    const cab = entrada ? entrada.cabeceo : 0;
    const ala = entrada ? entrada.alabeo : 0;
    const gui = entrada ? entrada.guinada : 0;
    const acel = entrada ? entrada.acelerador : 0;

    // Suavizado exponencial (independiente del framerate) de las velocidades angulares.
    const k = 1 - Math.exp(-C.suavizado * dt);
    this._vCab += (cab * C.maxCabeceo - this._vCab) * k;
    this._vAla += (ala * C.maxAlabeo - this._vAla) * k;
    this._vGui += (gui * C.maxGuinada - this._vGui) * k;

    // Rotaciones sobre los ejes LOCALES de la nave (vuelo tipo caza, sin gimbal lock).
    this.nave.rotateX(this._vCab * dt); // +X = morro arriba
    this.nave.rotateY(-this._vGui * dt); // guiñada a la derecha = giro negativo en Y
    this.nave.rotateZ(-this._vAla * dt); // alabeo a la derecha = giro negativo en Z

    // Acelerador: en reposo mantiene la velocidad de crucero.
    const objetivo =
      acel >= 0
        ? C.rapidezCrucero + (C.rapidezMax - C.rapidezCrucero) * acel
        : C.rapidezCrucero + (C.rapidezCrucero - C.rapidezMin) * acel;
    this.rapidez += (objetivo - this.rapidez) * (1 - Math.exp(-C.respuestaRapidez * dt));

    this.adelante.set(0, 0, -1).applyQuaternion(this.nave.quaternion);
    this.velocidad.copy(this.adelante).multiplyScalar(this.rapidez);
    this.nave.position.addScaledVector(this.velocidad, dt);

    // Regeneración de escudos tras un rato sin recibir daño.
    this._sinDano += dt;
    if (this._sinDano > C.retardoRegen && this.escudo < C.escudoMax) {
      this.escudo = Math.min(C.escudoMax, this.escudo + C.regenEscudo * dt);
    }

    // Las armas necesitan la matriz de mundo actualizada este mismo frame.
    this.nave.updateMatrixWorld(true);
  }

  /** Fracción de potencia 0..1 (para el sonido del motor). */
  get potencia() {
    return (this.rapidez - C.rapidezMin) / (C.rapidezMax - C.rapidezMin);
  }

  /**
   * Aplica daño: primero al escudo y el sobrante al casco.
   * @param {number} cantidad
   * @param {boolean} [silencioso] true para daño continuo (roce) sin avisos por frame
   */
  recibirImpacto(cantidad, silencioso = false) {
    if (!this.vivo) return;
    this._sinDano = 0;
    const absorbido = Math.min(this.escudo, cantidad);
    this.escudo -= absorbido;
    this.casco -= cantidad - absorbido;
    if (this.casco <= 0) {
      this.casco = 0;
      this.vivo = false;
    }
    if (!silencioso && this.alImpacto) this.alImpacto(cantidad, absorbido >= cantidad);
  }

  /** Posición en el mundo de la boca del cañón `i` (0..3). */
  bocaMundo(i, destino) {
    return destino.copy(BOCAS[i]).applyMatrix4(this.nave.matrixWorld);
  }

  /**
   * Alinea la cabeza real del usuario con el punto de vista de la cabina.
   * En escritorio simplemente deja la cámara en el origen local.
   */
  recentrar(renderer) {
    const rig = this.rigCamara;
    if (!renderer.xr.isPresenting) {
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      this.camara.position.set(0, 0, 0);
      this.camara.quaternion.identity();
      return;
    }
    // La pose de la cabeza (en el espacio de referencia) está en camara.position/quaternion.
    _euler.setFromQuaternion(this.camara.quaternion, 'YXZ');
    const giro = _euler.y;
    rig.rotation.set(0, -giro, 0);
    _v.copy(this.camara.position).applyAxisAngle(EJE_Y, -giro);
    rig.position.set(-_v.x, -_v.y, -_v.z);
  }
}
