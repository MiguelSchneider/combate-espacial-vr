// ---------------------------------------------------------------------------
// pantallas.js — Pantallas "vivas" de la cabina.
//
// Todas las pantallas secundarias (osciloscopio, horizonte artificial, barrido
// de sensores, relojes de motor, matrices de datos y de testigos) se dibujan
// con UN solo shader y UNA sola malla: cada rectángulo lleva un atributo
// `modo` que elige qué se pinta dentro. No hay texturas ni lienzos que subir a
// la GPU: la animación sale del tiempo y de unos pocos datos reales de la nave
// (velocidad, escudo, casco, alabeo y cabeceo).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Modos de pantalla (deben coincidir con el shader). */
export const MODO = {
  OSCILOSCOPIO: 0,
  ESTADO: 1,
  BARRIDO: 2,
  HORIZONTE: 3,
  RELOJES: 4,
  DATOS: 5,
  TESTIGOS: 6,
};

/**
 * Lista de pantallas: [ancho, alto, x, y, z, rx, ry, modo]. El giro se aplica
 * como en `caja()` de geom.js: primero Y y después X. Las carcasas que las
 * sostienen están en `crearGeometriaCabina()` (player.js).
 */
export const PANTALLAS = [
  // Auxiliares de las consolas laterales (sobre su carcasa, adelantadas 1,6 cm).
  [0.23, 0.16, -0.7205, -0.3075, -0.759, -0.35, 0.5, MODO.OSCILOSCOPIO],
  [0.23, 0.16, 0.7205, -0.3075, -0.759, -0.35, -0.5, MODO.RELOJES],
  // Instrumentos en los montantes de la carlinga: horizonte y barrido de sensores.
  [0.12, 0.12, -0.684, -0.02, -0.724, 0, 0.8, MODO.HORIZONTE],
  [0.12, 0.12, 0.684, -0.02, -0.724, 0, -0.8, MODO.BARRIDO],
  // Tabletas inclinadas sobre las consolas laterales.
  [0.19, 0.14, -0.755, -0.378, -0.4, -1.0, 0.25, MODO.DATOS],
  [0.19, 0.14, 0.755, -0.378, -0.4, -1.0, -0.25, MODO.ESTADO],
  // Tiras de testigos bajo el borde de la carlinga (miran hacia dentro).
  [0.6, 0.036, -0.861, -0.424, -0.25, 0, Math.PI / 2, MODO.TESTIGOS],
  [0.6, 0.036, 0.861, -0.424, -0.25, 0, -Math.PI / 2, MODO.TESTIGOS],
  // Panel de avisos sobre el monitor central y columna junto al radar.
  [0.6, 0.034, 0, -0.2475, -0.7985, -0.6, 0, MODO.TESTIGOS],
  [0.04, 0.2, 0.37, -0.418, -0.707, -0.6, 0, MODO.TESTIGOS],
  // Pantalla del pedestal, entre las rodillas.
  [0.2, 0.13, 0, -0.598, -0.47, -0.9, 0, MODO.DATOS],
];

const VERT = /* glsl */ `
  attribute float modo;
  attribute float aspecto;
  varying vec2 vUv;
  varying float vModo;
  varying float vAspecto;
  void main() {
    vUv = uv;
    vModo = modo;
    vAspecto = aspecto;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying float vModo;
  varying float vAspecto;
  uniform float uT;
  uniform float uVel;      // 0..1
  uniform float uEscudo;   // 0..1
  uniform float uCasco;    // 0..1
  uniform float uAlabeo;   // rad
  uniform float uCabeceo;  // rad

  const vec3 CIAN = vec3(0.35, 0.85, 1.0);
  const vec3 VERDE = vec3(0.35, 1.0, 0.5);
  const vec3 AMBAR = vec3(1.0, 0.66, 0.2);
  const vec3 ROJO = vec3(1.0, 0.25, 0.18);
  const vec3 FONDO = vec3(0.01, 0.035, 0.055);

  float h11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float linea(float d, float g) { return 1.0 - smoothstep(0.0, g, abs(d)); }
  float rejilla(vec2 uv, vec2 n) {
    vec2 g = abs(fract(uv * n) - 0.5);
    return step(0.47, max(g.x, g.y));
  }
  vec3 nivel(float f) { return f > 0.5 ? VERDE : f > 0.25 ? AMBAR : ROJO; }

  // Renglones de "texto": guiones de largo irregular que suben poco a poco.
  float texto(vec2 uv, float columnas, float filas, float rapidez) {
    vec2 g = vec2(uv.x * columnas, uv.y * filas + uT * rapidez);
    vec2 id = floor(g);
    vec2 f = fract(g);
    float largo = 0.35 + 0.6 * h21(vec2(id.y, 3.0));           // cada renglón, su largo
    float palabra = step(0.22, h21(id + vec2(0.0, 7.0)));      // huecos entre palabras
    float dentro = step(id.x / columnas, largo) * palabra;
    return dentro * step(0.12, f.x) * step(0.3, f.y) * step(f.y, 0.7);
  }

  float onda(float x, float t, float s) {
    return 0.5 + 0.2 * sin(x * 9.0 + t * 1.7 + s) + 0.1 * sin(x * 23.0 - t * 2.9 + s * 2.0) + 0.05 * sin(x * 51.0 + t * 5.3);
  }

  // --- 0: osciloscopio con dos trazas, ecualizador y telemetría -----------
  vec3 osciloscopio(vec2 uv) {
    vec3 c = FONDO + rejilla(uv, vec2(10.0, 7.0)) * vec3(0.02, 0.06, 0.08);
    float y = (uv.y - 0.3) / 0.7;
    if (uv.y > 0.3) {
      if (uv.x < 0.7) {
        float x = uv.x / 0.7;
        float y1 = 0.5 + (onda(x, uT, 0.0) - 0.5) * (0.6 + uVel);
        float y2 = 0.5 + (onda(x * 1.3, uT * 0.6, 2.0) - 0.5) * 0.55;
        c += CIAN * linea(y - y1, 0.045);
        c += AMBAR * 0.75 * linea(y - y2, 0.035);
        c += CIAN * 0.18 * linea(x - fract(uT * 0.22), 0.02);   // línea de barrido
      } else {
        float g = (uv.x - 0.72) / 0.26 * 5.0;
        float n = floor(g);
        float alto = 0.2 + 0.75 * abs(sin(uT * (0.9 + n * 0.31) + n * 1.9)) * (0.5 + 0.5 * h11(n + floor(uT * 3.0)));
        float dentro = step(0.0, g) * step(g, 5.0) * step(0.2, fract(g)) * step(fract(g), 0.85) * step(0.04, y) * step(y, alto);
        c += mix(VERDE, AMBAR, step(0.72, y)) * dentro * step(0.3, fract(y * 13.0));
      }
    } else {
      c += CIAN * 0.75 * texto(vec2(uv.x, uv.y / 0.3), 34.0, 4.0, 0.35);
    }
    return c;
  }

  // --- 1: estado de sistemas (las tres primeras barras son datos reales) ---
  vec3 estado(vec2 uv) {
    vec3 c = FONDO;
    float filas = 7.0;
    float fila = floor((1.0 - uv.y) * filas);
    float fy = fract((1.0 - uv.y) * filas);
    if (fila < 1.0) {
      // Cabecera: rótulo y un testigo que late.
      c += CIAN * 0.8 * texto(vec2(uv.x, fy), 18.0, 1.0, 0.0) * step(uv.x, 0.6);
      c += VERDE * step(0.86, uv.x) * step(uv.x, 0.95) * step(0.25, fy) * step(fy, 0.75) * step(0.0, sin(uT * 4.0));
      return c;
    }
    float f = 0.5 + 0.45 * sin(uT * (0.25 + fila * 0.11) + fila * 2.3);
    if (fila < 2.0) f = uEscudo;
    else if (fila < 3.0) f = uCasco;
    else if (fila < 4.0) f = uVel;
    float enFila = step(0.28, fy) * step(fy, 0.74);
    c += CIAN * 0.7 * enFila * step(0.04, uv.x) * step(uv.x, 0.2) * step(0.3, h21(vec2(floor(uv.x * 40.0), fila)));
    float x = (uv.x - 0.26) / 0.7;
    float dentro = step(0.0, x) * step(x, 1.0) * enFila;
    float segmento = step(0.18, fract(x * 22.0));
    c += dentro * segmento * (x < f ? nivel(f) * 0.95 : vec3(0.05, 0.1, 0.13));
    return c;
  }

  // --- 2: barrido de sensores -------------------------------------------
  vec3 barrido(vec2 uv) {
    vec2 p = (uv - 0.5) * 2.0;
    float r = length(p);
    vec3 c = FONDO;
    if (r > 0.96) return c * 0.5 + CIAN * 0.5 * linea(r - 0.975, 0.02);
    c += CIAN * 0.3 * (linea(r - 0.32, 0.018) + linea(r - 0.64, 0.018) + linea(r - 0.93, 0.02));
    c += CIAN * 0.16 * (linea(p.x, 0.014) + linea(p.y, 0.014));
    float a = atan(p.y, p.x);
    float d = mod(uT * 1.6 - a, 6.2831853) / 6.2831853;   // 0 justo tras pasar el haz
    float estela = pow(1.0 - d, 5.0);
    c += VERDE * 0.55 * estela;
    c += VERDE * linea(d, 0.012);
    // Ecos: puntos fijos que se encienden cuando el haz pasa por ellos.
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float ang = h11(fi + 1.0) * 6.2831853 + uT * 0.05 * (h11(fi + 9.0) - 0.5);
      vec2 q = vec2(cos(ang), sin(ang)) * (0.25 + 0.6 * h11(fi + 4.0));
      float dq = mod(uT * 1.6 - ang, 6.2831853) / 6.2831853;
      c += mix(AMBAR, ROJO, step(0.5, h11(fi + 2.0))) * (1.0 - smoothstep(0.03, 0.07, length(p - q))) * pow(1.0 - dq, 2.0) * 1.4;
    }
    return c;
  }

  // --- 3: horizonte artificial (alabeo y cabeceo reales) -----------------
  vec3 horizonte(vec2 uv) {
    vec2 p = (uv - 0.5) * 2.0;
    float r = length(p);
    if (r > 0.94) {
      // Bisel con marcas de alabeo cada 30 grados.
      float a = atan(p.y, p.x);
      float marca = step(0.9, cos(a * 12.0)) * step(0.0, p.y);
      return vec3(0.03, 0.05, 0.07) + CIAN * 0.5 * marca + CIAN * 0.35 * linea(r - 0.94, 0.02);
    }
    float co = cos(uAlabeo);
    float si = sin(uAlabeo);
    vec2 q = vec2(p.x * co + p.y * si, -p.x * si + p.y * co);
    float y = q.y + uCabeceo * 1.3;
    vec3 cielo = mix(vec3(0.12, 0.42, 0.78), vec3(0.03, 0.14, 0.4), clamp(y, 0.0, 1.0));
    vec3 tierra = mix(vec3(0.5, 0.3, 0.12), vec3(0.2, 0.11, 0.04), clamp(-y, 0.0, 1.0));
    vec3 c = y > 0.0 ? cielo : tierra;
    c = mix(c, vec3(1.0), linea(y, 0.025));
    // Escalera de cabeceo: una raya cada cierto ángulo, más corta cuanto más lejos.
    float paso = 0.26;
    float k = y / paso;
    float cerca = abs(k - floor(k + 0.5));
    float ancho = mod(floor(k + 0.5), 2.0) < 0.5 ? 0.3 : 0.16;
    c = mix(c, vec3(1.0), 0.8 * step(cerca * paso, 0.012) * step(abs(q.x), ancho) * step(0.1, abs(y)));
    // Símbolo fijo de la nave.
    float alas = step(abs(p.y), 0.03) * step(0.22, abs(p.x)) * step(abs(p.x), 0.62);
    float centro = 1.0 - smoothstep(0.04, 0.06, r);
    c = mix(c, AMBAR, max(alas, centro));
    return c;
  }

  // --- 4: relojes de motor -----------------------------------------------
  float aguja(vec2 p, float ang, float largo) {
    vec2 d = vec2(cos(ang), sin(ang));
    float t = clamp(dot(p, d), 0.0, largo);
    return 1.0 - smoothstep(0.02, 0.05, length(p - d * t));
  }
  vec3 reloj(vec2 p, float valor, vec3 tono) {
    float r = length(p);
    vec3 c = vec3(0.0);
    if (r > 1.0) return c;
    float a = atan(p.y, p.x);
    // Escala: de 225 grados (mínimo) a -45 grados (máximo), en sentido horario.
    float t = (3.92699 - (a < -1.5708 ? a + 6.2831853 : a)) / 4.71239;
    float enArco = step(0.0, t) * step(t, 1.0);
    float corona = step(0.78, r) * step(r, 0.94);
    c += enArco * corona * step(0.25, fract(t * 20.0)) * (t > 0.82 ? ROJO : t < valor ? tono : vec3(0.06, 0.12, 0.15));
    c += vec3(0.9) * aguja(p, 3.92699 - clamp(valor, 0.0, 1.0) * 4.71239, 0.7);
    c += tono * (1.0 - smoothstep(0.07, 0.1, r));
    return c;
  }
  vec3 relojes(vec2 uv) {
    vec3 c = FONDO;
    vec2 p = vec2((uv.x - 0.5) * vAspecto, uv.y - 0.5) * 2.0;
    float tiemble = 0.012 * sin(uT * 23.0) + 0.02 * sin(uT * 3.1);
    c += reloj((p - vec2(-0.72, 0.22)) / 0.62, 0.12 + 0.8 * uVel + tiemble, CIAN);
    c += reloj((p - vec2(0.72, 0.22)) / 0.62, 0.3 + 0.45 * uVel + 0.08 * sin(uT * 0.7), AMBAR);
    // Franja inferior: tres barritas horizontales y telemetría.
    if (uv.y < 0.2) {
      float n = floor(uv.x * 3.0);
      float x = fract(uv.x * 3.0);
      float f = 0.5 + 0.4 * sin(uT * (0.4 + n * 0.2) + n * 2.1);
      float dentro = step(0.1, x) * step(x, 0.9) * step(0.3, uv.y / 0.2) * step(uv.y / 0.2, 0.7);
      c += dentro * ((x - 0.1) / 0.8 < f ? VERDE * 0.9 : vec3(0.05, 0.1, 0.13));
    }
    return c;
  }

  // --- 5: matriz de datos --------------------------------------------------
  vec3 datos(vec2 uv) {
    vec3 c = FONDO;
    vec2 g = vec2(uv.x * 14.0, uv.y * 9.0);
    vec2 id = floor(g);
    vec2 f = fract(g);
    float ritmo = 0.6 + 3.0 * h11(id.x + 3.0);
    float v = h21(id + floor(uT * ritmo + id.y * 0.37));
    float celda = step(0.14, f.x) * step(f.x, 0.86) * step(0.2, f.y) * step(f.y, 0.8);
    // Una columna resaltada recorre la pantalla.
    float cursor = step(abs(id.x - floor(mod(uT * 2.2, 14.0))), 0.5);
    vec3 tono = mix(CIAN, VERDE, step(0.6, h11(id.x)));
    c += celda * tono * (0.12 + 0.75 * step(0.45, v) * (0.4 + 0.6 * v)) * (1.0 + cursor);
    c += celda * AMBAR * step(0.965, v);
    return c;
  }

  // --- 6: matriz de testigos (los dos primeros avisan de casco y escudo) ---
  vec3 testigos(vec2 uv) {
    vec3 c = vec3(0.012, 0.016, 0.02);
    float largo = max(vAspecto, 1.0 / vAspecto);
    float n = floor(largo * 1.05 + 0.5);
    float t = vAspecto > 1.0 ? uv.x : 1.0 - uv.y;
    float s = vAspecto > 1.0 ? uv.y : uv.x;
    float id = floor(t * n);
    vec2 f = vec2(fract(t * n), s) - 0.5;
    float led = 1.0 - smoothstep(0.2, 0.3, max(abs(f.x), abs(f.y) * 0.9));
    float azar = h11(id + 11.0);
    vec3 tono = azar > 0.8 ? AMBAR : azar > 0.72 ? CIAN : VERDE;
    float encendido = step(0.45, h11(id * 3.7 + floor(uT * (0.15 + 1.2 * h11(id + 5.0)))));
    if (id < 0.5) {
      tono = ROJO;
      encendido = uCasco < 0.35 ? step(0.0, sin(uT * 12.0)) : 0.0;
    } else if (id < 1.5) {
      tono = AMBAR;
      encendido = uEscudo < 0.3 ? step(0.0, sin(uT * 6.0)) : 0.0;
    }
    c += led * tono * (0.08 + 0.62 * encendido);
    return c;
  }

  void main() {
    vec3 c;
    if (vModo < 0.5) c = osciloscopio(vUv);
    else if (vModo < 1.5) c = estado(vUv);
    else if (vModo < 2.5) c = barrido(vUv);
    else if (vModo < 3.5) c = horizonte(vUv);
    else if (vModo < 4.5) c = relojes(vUv);
    else if (vModo < 5.5) c = datos(vUv);
    else c = testigos(vUv);

    // Acabado de monitor: líneas de barrido, marco fino y bordes algo más oscuros.
    if (vModo < 5.5) {
      c *= 0.86 + 0.14 * step(0.5, fract(vUv.y * 70.0));
      vec2 b = min(vUv, 1.0 - vUv);
      c *= 0.55 + 0.45 * smoothstep(0.0, 0.12, min(b.x * vAspecto, b.y));
      // Casco crítico: toda la cabina late en rojo.
      if (uCasco < 0.35) c = mix(c, ROJO * dot(c, vec3(0.5)), 0.5 + 0.5 * sin(uT * 8.0));
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

/**
 * Crea la malla con todas las pantallas. Devuelve la malla y sus uniformes.
 * @returns {THREE.Mesh}
 */
export function crearPantallasVivas() {
  const partes = [];
  for (const [w, h, x, y, z, rx, ry, modo] of PANTALLAS) {
    const g = new THREE.PlaneGeometry(w, h);
    g.rotateY(ry);
    g.rotateX(rx);
    g.translate(x, y, z);
    g.setAttribute('modo', new THREE.BufferAttribute(new Float32Array(4).fill(modo), 1));
    g.setAttribute('aspecto', new THREE.BufferAttribute(new Float32Array(4).fill(w / h), 1));
    partes.push(g);
  }
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uT: { value: 0 },
      uVel: { value: 0.4 },
      uEscudo: { value: 1 },
      uCasco: { value: 1 },
      uAlabeo: { value: 0 },
      uCabeceo: { value: 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  const malla = new THREE.Mesh(mergeGeometries(partes), material);
  malla.frustumCulled = false;
  return malla;
}
