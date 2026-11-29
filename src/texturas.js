// ---------------------------------------------------------------------------
// texturas.js — Texturas procedurales generadas en canvas al arrancar.
// No hay un solo archivo de imagen: todo sale de ruido y dibujo 2D.
//
//   texturasCasco()   -> color + relieve (normal map) + rugosidad/metal de un
//                        blindaje de paneles, TESELABLE (se repite sin costuras).
//   texturaCielo()    -> fondo equirectangular: Vía Láctea, nebulosas y estrellas.
//   texturaPlaneta()  -> superficie de un planeta con océanos, tierra y nubes.
//   texturaConsola()  -> botonera luminosa para las consolas de la cabina.
//
// Se ejecutan una sola vez; el coste está en la carga, no en el juego.
// ---------------------------------------------------------------------------
import * as THREE from 'three';

// --- Aleatoriedad y ruido determinista --------------------------------------

/** Generador pseudoaleatorio con semilla (mulberry32): mismo aspecto en cada carga. */
export function azar(semilla) {
  let s = semilla >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x, y, z, s) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Interpolación quíntica: derivada continua, sin las aristas de rejilla del ruido de valor.
const suave = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Ruido de valor 3D (0..1). Con `periodo` > 0 se repite: sirve para texturas teselables. */
function ruido3(x, y, z, s, periodo = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = suave(x - xi), v = suave(y - yi), w = suave(z - zi);
  const m = periodo > 0 ? (a) => ((a % periodo) + periodo) % periodo : (a) => a;
  const x0 = m(xi), x1 = m(xi + 1), y0 = m(yi), y1 = m(yi + 1), z0 = m(zi), z1 = m(zi + 1);
  const a = hash3(x0, y0, z0, s), b = hash3(x1, y0, z0, s);
  const c = hash3(x0, y1, z0, s), d = hash3(x1, y1, z0, s);
  const e = hash3(x0, y0, z1, s), f = hash3(x1, y0, z1, s);
  const g = hash3(x0, y1, z1, s), h = hash3(x1, y1, z1, s);
  const ab = a + (b - a) * u, cd = c + (d - c) * u, ef = e + (f - e) * u, gh = g + (h - g) * u;
  const abcd = ab + (cd - ab) * v, efgh = ef + (gh - ef) * v;
  return abcd + (efgh - abcd) * w;
}

/** Ruido fractal: suma de octavas (0..1 aprox.). */
function fbm3(x, y, z, octavas, s, periodo = 0) {
  let suma = 0, amp = 0.5, f = 1;
  for (let o = 0; o < octavas; o++) {
    suma += amp * ruido3(x * f, y * f, z * f, s + o * 17, periodo * f);
    f *= 2;
    amp *= 0.5;
    if (periodo === 0) {
      // Gira el dominio en cada octava para que las rejillas de las distintas
      // octavas no se alineen (si no, se adivina una cuadrícula en el cielo).
      // No se hace en modo teselable porque rompería la repetición.
      const nx = 0.36 * x + 0.48 * y - 0.8 * z + 3.1;
      const ny = -0.8 * x + 0.6 * y + 1.7;
      const nz = 0.48 * x + 0.64 * y + 0.6 * z - 2.3;
      x = nx;
      y = ny;
      z = nz;
    }
  }
  return suma;
}

function lienzo(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function aTextura(canvas, { color = false, repetir = false, anisotropia = 1 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  if (repetir) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropia;
  return t;
}

// --- Blindaje de paneles ------------------------------------------------------

/**
 * Genera el juego de texturas del casco.
 * @param {object} o
 * @param {number} o.tam lado en píxeles (potencia de 2)
 * @param {number} o.semilla
 * @param {number} o.relieve fuerza del normal map
 * @param {number} o.anisotropia
 * @param {boolean} o.conRelieve false = no genera normal map (calidad baja)
 */
export function texturasCasco({ tam = 512, semilla = 7, relieve = 2.2, anisotropia = 4, conRelieve = true } = {}) {
  const rnd = azar(semilla);

  // 1) Disposición de paneles por subdivisión recursiva. Los bordes del
  //    cuadrado siempre son junta, así que la textura tesela sin costuras.
  const paneles = [];
  const dividir = (x, y, w, h, nivel) => {
    const minimo = tam / 14;
    const puede = w > minimo * 2 || h > minimo * 2;
    if (nivel < 2 || (puede && rnd() < 0.78 - nivel * 0.07)) {
      const horizontal = w > h ? rnd() < 0.8 : rnd() < 0.2;
      if (horizontal && w > minimo * 2) {
        const c = Math.round(w * (0.3 + rnd() * 0.4));
        dividir(x, y, c, h, nivel + 1);
        dividir(x + c, y, w - c, h, nivel + 1);
        return;
      }
      if (h > minimo * 2) {
        const c = Math.round(h * (0.3 + rnd() * 0.4));
        dividir(x, y, w, c, nivel + 1);
        dividir(x, y + c, w, h - c, nivel + 1);
        return;
      }
    }
    paneles.push({ x, y, w, h, alto: rnd(), tono: rnd(), rugo: rnd(), tipo: rnd() });
  };
  dividir(0, 0, tam, tam, 0);

  const cAltura = lienzo(tam, tam);
  const cColor = lienzo(tam, tam);
  const cRugo = lienzo(tam, tam);
  const a = cAltura.getContext('2d');
  const k = cColor.getContext('2d');
  const r = cRugo.getContext('2d');

  // Fondo = juntas: hundidas, oscuras y rugosas.
  a.fillStyle = 'rgb(30,30,30)';
  a.fillRect(0, 0, tam, tam);
  k.fillStyle = 'rgb(96,96,99)';
  k.fillRect(0, 0, tam, tam);
  // Canal G = rugosidad, canal B = metalicidad (así lo lee MeshStandardMaterial).
  r.fillStyle = 'rgb(0,235,120)';
  r.fillRect(0, 0, tam, tam);

  const j = Math.max(1, Math.round(tam / 256)); // grosor de la junta
  for (const p of paneles) {
    const x = p.x + j, y = p.y + j, w = p.w - 2 * j, h = p.h - 2 * j;
    if (w <= 0 || h <= 0) continue;

    const alto = Math.round(120 + p.alto * 70);
    a.fillStyle = `rgb(${alto},${alto},${alto})`;
    a.fillRect(x, y, w, h);

    // Tono del panel: casi todos neutros, alguno claramente más claro u oscuro.
    let t = 196 + p.tono * 26;
    if (p.tipo < 0.05) t -= 48;
    else if (p.tipo > 0.95) t += 14;
    k.fillStyle = `rgb(${t | 0},${t | 0},${(t + 4) | 0})`;
    k.fillRect(x, y, w, h);

    const rug = Math.round(95 + p.rugo * 85);
    const met = p.tipo < 0.05 ? 110 : 215;
    r.fillStyle = `rgb(0,${rug},${met})`;
    r.fillRect(x, y, w, h);

    // Detalle interior según el tipo de panel.
    if (p.tipo > 0.72 && p.tipo < 0.84 && w > 14 && h > 14) {
      // Rejilla de ventilación: lamas paralelas hundidas.
      const paso = Math.max(3, Math.round(tam / 128));
      a.fillStyle = 'rgb(60,60,60)';
      k.fillStyle = 'rgba(20,20,22,0.55)';
      for (let yy = y + paso; yy < y + h - paso; yy += paso * 2) {
        a.fillRect(x + paso, yy, w - 2 * paso, paso);
        k.fillRect(x + paso, yy, w - 2 * paso, paso);
      }
    } else if (p.tipo > 0.84 && p.tipo < 0.93 && w > 16 && h > 16) {
      // Placa atornillada en relieve.
      const m = Math.round(Math.min(w, h) * 0.22);
      a.fillStyle = 'rgb(225,225,225)';
      a.fillRect(x + m, y + m, w - 2 * m, h - 2 * m);
      k.fillStyle = 'rgba(255,255,255,0.10)';
      k.fillRect(x + m, y + m, w - 2 * m, h - 2 * m);
    }

    // Remaches en las esquinas de los paneles grandes.
    if (w > tam / 9 && h > tam / 9) {
      const d = Math.max(2, Math.round(tam / 170));
      a.fillStyle = 'rgb(245,245,245)';
      k.fillStyle = 'rgba(0,0,0,0.25)';
      for (const [rx, ry] of [[x + d * 2, y + d * 2], [x + w - d * 3, y + d * 2], [x + d * 2, y + h - d * 3], [x + w - d * 3, y + h - d * 3]]) {
        a.fillRect(rx, ry, d, d);
        k.fillRect(rx, ry, d, d);
      }
    }
  }

  // 2) Suciedad y desgaste: ruido teselable que modula color y rugosidad.
  const imgK = k.getImageData(0, 0, tam, tam);
  const imgR = r.getImageData(0, 0, tam, tam);
  const dk = imgK.data;
  const dr = imgR.data;
  const P = 8; // el ruido se repite cada `tam` píxeles
  for (let y = 0; y < tam; y++) {
    for (let x = 0; x < tam; x++) {
      const u = (x / tam) * P, v = (y / tam) * P;
      const mugre = fbm3(u, v, 0.5, 4, semilla + 100, P);
      const vetas = fbm3(u * 0.5, v * 6, 3.5, 2, semilla + 200, P); // chorretones verticales
      const f = 0.72 + mugre * 0.42 - Math.max(0, vetas - 0.55) * 0.5;
      const i = (y * tam + x) * 4;
      dk[i] = Math.min(255, dk[i] * f);
      dk[i + 1] = Math.min(255, dk[i + 1] * f);
      dk[i + 2] = Math.min(255, dk[i + 2] * f);
      dr[i + 1] = Math.min(255, dr[i + 1] + (mugre - 0.5) * 90); // lo sucio brilla menos
    }
  }
  k.putImageData(imgK, 0, 0);
  r.putImageData(imgR, 0, 0);

  const resultado = {
    map: aTextura(cColor, { color: true, repetir: true, anisotropia }),
    rugosidad: aTextura(cRugo, { repetir: true, anisotropia }),
    normal: null,
  };

  // 3) Normal map a partir del mapa de alturas (filtro de Sobel con envoltura).
  if (conRelieve) {
    const alt = a.getImageData(0, 0, tam, tam).data;
    const cNormal = lienzo(tam, tam);
    const n = cNormal.getContext('2d');
    const imgN = n.createImageData(tam, tam);
    const dn = imgN.data;
    const H = (x, y) => alt[(((y + tam) % tam) * tam + ((x + tam) % tam)) * 4] / 255;
    for (let y = 0; y < tam; y++) {
      for (let x = 0; x < tam; x++) {
        const dx = (H(x + 1, y) - H(x - 1, y)) * relieve;
        const dy = (H(x, y + 1) - H(x, y - 1)) * relieve;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const i = (y * tam + x) * 4;
        dn[i] = (-dx * inv * 0.5 + 0.5) * 255;
        dn[i + 1] = (dy * inv * 0.5 + 0.5) * 255; // la imagen crece hacia abajo, V hacia arriba
        dn[i + 2] = (inv * 0.5 + 0.5) * 255;
        dn[i + 3] = 255;
      }
    }
    n.putImageData(imgN, 0, 0);
    resultado.normal = aTextura(cNormal, { repetir: true, anisotropia });
  }
  return resultado;
}

// --- Cielo --------------------------------------------------------------------

/** Dirección unitaria de un píxel equirectangular. */
function direccion(u, v, d) {
  const theta = u * Math.PI * 2;
  const phi = v * Math.PI;
  const s = Math.sin(phi);
  d[0] = s * Math.cos(theta);
  d[1] = Math.cos(phi);
  d[2] = s * Math.sin(theta);
}

/**
 * Fondo de espacio profundo: banda galáctica con polvo oscuro, nebulosas
 * tenues y miles de estrellas. El espacio real es casi negro: se mantiene
 * oscuro a propósito para que el contraste con las naves sea creíble.
 */
export function texturaCielo({ ancho = 2048, semilla = 21 } = {}) {
  const alto = ancho / 2;
  const rnd = azar(semilla);

  // La nube se calcula a media resolución (es difusa) y luego se amplía.
  const w = ancho / 2, h = alto / 2;
  const cNube = lienzo(w, h);
  const cn = cNube.getContext('2d');
  const img = cn.createImageData(w, h);
  const px = img.data;
  const d = [0, 0, 0];
  // Normal del plano galáctico (inclinado, para que la banda cruce en diagonal).
  const gx = 0.32, gy = 0.86, gz = -0.4;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      direccion((x + 0.5) / w, (y + 0.5) / h, d);
      const lat = d[0] * gx + d[1] * gy + d[2] * gz; // distancia al plano galáctico
      const banda = Math.exp(-lat * lat * 16);

      const n1 = fbm3(d[0] * 2.2 + 5, d[1] * 2.2, d[2] * 2.2, 5, semilla);
      const polvo = fbm3(d[0] * 5 + 9, d[1] * 5 + 3, d[2] * 5, 5, semilla + 31);
      const n2 = fbm3(d[0] * 3 + 20, d[1] * 3 + 7, d[2] * 3 - 4, 5, semilla + 63);

      // Brillo estelar difuso de la banda, recortado por las franjas de polvo.
      let luz = banda * (0.25 + 0.9 * n1) * (1 - Math.max(0, Math.min(1, (polvo - 0.42) * 4.5)) * 0.85);
      // Nebulosas de emisión: manchas sueltas con color.
      const neb = Math.pow(Math.max(0, n2 - 0.52) * 2.6, 2) * (0.35 + banda * 0.9);

      const calido = fbm3(d[0] * 1.5, d[1] * 1.5 + 11, d[2] * 1.5, 3, semilla + 90);
      let r = luz * (0.5 + 0.4 * calido) + neb * 0.85;
      let g = luz * 0.48 + neb * 0.22;
      let b = luz * (0.62 - 0.2 * calido) + neb * 0.55;
      // Velo azulado tenue fuera de la banda, para que el fondo no sea negro plano.
      b += 0.012 + 0.02 * n1;
      r += 0.006;
      g += 0.008;

      const i = (y * w + x) * 4;
      px[i] = Math.min(255, r * 115);
      px[i + 1] = Math.min(255, g * 115);
      px[i + 2] = Math.min(255, b * 115);
      px[i + 3] = 255;
    }
  }
  cn.putImageData(img, 0, 0);

  const c = lienzo(ancho, alto);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cNube, 0, 0, ancho, alto);

  // Estrellas: más densas cerca de la banda, con ligera variación de color.
  ctx.globalCompositeOperation = 'lighter';
  const total = Math.round(ancho * 4.5);
  for (let i = 0; i < total; i++) {
    const u = rnd(), v = Math.acos(1 - 2 * rnd()) / Math.PI; // uniforme sobre la esfera
    direccion(u, v, d);
    const lat = d[0] * gx + d[1] * gy + d[2] * gz;
    if (rnd() > 0.3 + 0.7 * Math.exp(-lat * lat * 10)) continue;
    const brillo = Math.pow(rnd(), 5); // muchas débiles, pocas brillantes
    const tinte = rnd();
    const cr = 200 + 55 * tinte, cb = 255 - 70 * tinte;
    ctx.fillStyle = `rgba(${cr | 0},${(215 + 30 * rnd()) | 0},${cb | 0},${0.25 + 0.75 * brillo})`;
    const t = brillo > 0.75 ? 2 : 1;
    // Cerca de los polos un píxel cubre menos cielo: se ensancha para compensar.
    const estira = Math.min(6, 1 / Math.max(0.15, Math.sin(v * Math.PI)));
    ctx.fillRect(u * ancho, v * alto, t * estira, t);
  }
  ctx.globalCompositeOperation = 'source-over';

  const t = aTextura(c, { color: true });
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

// --- Planeta ------------------------------------------------------------------

export function texturaPlaneta({ ancho = 1024, semilla = 5, anisotropia = 4 } = {}) {
  const alto = ancho / 2;
  const c = lienzo(ancho, alto);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(ancho, alto);
  const px = img.data;
  const d = [0, 0, 0];
  const mezcla = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));

  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      direccion((x + 0.5) / ancho, (y + 0.5) / alto, d);
      const relieve = fbm3(d[0] * 2.1 + 3, d[1] * 2.1, d[2] * 2.1 + 8, 6, semilla);
      const clima = fbm3(d[0] * 3 + 40, d[1] * 3, d[2] * 3, 4, semilla + 50);
      const latitud = Math.abs(d[1]);

      let r, g, b;
      if (relieve < 0.5) {
        // Océano: más claro en aguas someras.
        const f = (0.5 - relieve) * 6;
        r = mezcla(0.06, 0.01, f);
        g = mezcla(0.24, 0.05, f);
        b = mezcla(0.4, 0.17, f);
      } else {
        // Tierra: de vegetación a desierto y roca según altura y clima.
        const f = (relieve - 0.5) * 5;
        const arido = clima * 1.5 - 0.35 + latitud * 0.3;
        r = mezcla(mezcla(0.1, 0.42, arido), 0.36, f - 0.6);
        g = mezcla(mezcla(0.22, 0.33, arido), 0.32, f - 0.6);
        b = mezcla(mezcla(0.08, 0.2, arido), 0.3, f - 0.6);
      }
      // Casquetes polares de borde irregular.
      const hielo = (latitud + (clima - 0.5) * 0.25 - 0.8) * 9;
      r = mezcla(r, 0.86, hielo);
      g = mezcla(g, 0.9, hielo);
      b = mezcla(b, 0.95, hielo);

      // Nubes: bandas deformadas, más alargadas en longitud que en latitud.
      const nube = fbm3(d[0] * 3.4 + 70, d[1] * 6.5, d[2] * 3.4 + 10, 6, semilla + 99);
      const cobertura = Math.max(0, Math.min(1, (nube - 0.5) * 4.2));
      r = mezcla(r, 0.93, cobertura * 0.9);
      g = mezcla(g, 0.94, cobertura * 0.9);
      b = mezcla(b, 0.96, cobertura * 0.9);

      const i = (y * ancho + x) * 4;
      // Aproximación de gamma sRGB: los colores de arriba están pensados en lineal.
      px[i] = Math.sqrt(r) * 255;
      px[i + 1] = Math.sqrt(g) * 255;
      px[i + 2] = Math.sqrt(b) * 255;
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return aTextura(c, { color: true, anisotropia });
}

// --- Anillo -------------------------------------------------------------------

/**
 * Perfil radial de un sistema de anillos: una tira de 1 píxel de alto donde
 * la X es la distancia al planeta (0 = borde interior, 1 = exterior).
 * RGB = color del hielo/polvo, alfa = densidad (0 = hueco, se ven las estrellas).
 * Estructura inspirada en los anillos reales: uno interior tenue, uno central
 * denso y brillante, una gran división oscura, uno exterior con un hueco fino
 * y un hilo suelto al final.
 */
export function texturaAnillo({ ancho = 2048, semilla = 11 } = {}) {
  const c = lienzo(ancho, 1);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(ancho, 1);
  const px = img.data;
  const paso = (a, b, x) => Math.max(0, Math.min(1, (x - a) / (b - a)));

  for (let i = 0; i < ancho; i++) {
    const u = i / (ancho - 1);

    // Densidad base por zonas, con transiciones suaves.
    let dens =
      0.22 * paso(0.0, 0.03, u) * (1 - paso(0.17, 0.2, u)) + // anillo interior, tenue
      0.95 * paso(0.18, 0.22, u) * (1 - paso(0.5, 0.515, u)) + // anillo central, denso
      0.62 * paso(0.575, 0.59, u) * (1 - paso(0.9, 0.915, u)) + // anillo exterior
      0.5 * Math.exp(-Math.pow((u - 0.965) / 0.006, 2)); // hilo exterior
    // Hueco fino dentro del anillo exterior.
    dens *= 1 - 0.92 * Math.exp(-Math.pow((u - 0.845) / 0.004, 2));

    // Estructura fina: miles de anillitos a varias escalas.
    const grueso = fbm3(u * 14, 1.3, 0.7, 4, semilla);
    const medio = fbm3(u * 90, 4.1, 2.2, 3, semilla + 40);
    const fino = ruido3(u * 700, 9.5, 3.3, semilla + 80);
    dens *= 0.45 + 0.75 * grueso;
    dens *= 0.55 + 0.9 * medio;
    dens *= 0.75 + 0.5 * fino;
    // Huecos estrechos ocasionales.
    if (medio < 0.3) dens *= paso(0.2, 0.3, medio);
    dens = Math.max(0, Math.min(1, dens));

    // Color: crema claro donde hay mucho hielo, pardo donde es polvo fino.
    const calido = fbm3(u * 6, 7.7, 1.1, 3, semilla + 120);
    const brillo = 0.55 + 0.45 * Math.min(1, dens * 1.2);
    const r = brillo * (0.86 + 0.14 * calido);
    const g = brillo * (0.74 + 0.16 * calido);
    const b = brillo * (0.58 + 0.26 * (1 - calido) * (u > 0.57 ? 1.2 : 0.8));

    px[i * 4] = Math.min(255, r * 255);
    px[i * 4 + 1] = Math.min(255, g * 255);
    px[i * 4 + 2] = Math.min(255, b * 255);
    px[i * 4 + 3] = dens * 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = aTextura(c, { color: true, anisotropia: 8 });
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.premultiplyAlpha = false;
  return t;
}

// --- Resplandores --------------------------------------------------------------

/** Disco del sol con halo y destellos radiales. */
export function texturaSol(tam = 512) {
  const c = lienzo(tam, tam);
  const ctx = c.getContext('2d');
  const m = tam / 2;
  const g = ctx.createRadialGradient(m, m, 0, m, m, m);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.045, 'rgba(255,252,240,1)');
  g.addColorStop(0.08, 'rgba(255,236,190,0.75)');
  g.addColorStop(0.2, 'rgba(255,200,130,0.22)');
  g.addColorStop(0.5, 'rgba(255,170,110,0.05)');
  g.addColorStop(1, 'rgba(255,160,100,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, tam, tam);

  // Rayos de difracción finos.
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(m, m);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 6 + (i % 2) * 0.21);
    const rayo = ctx.createLinearGradient(-m, 0, m, 0);
    rayo.addColorStop(0, 'rgba(255,220,180,0)');
    rayo.addColorStop(0.5, 'rgba(255,240,220,0.5)');
    rayo.addColorStop(1, 'rgba(255,220,180,0)');
    ctx.fillStyle = rayo;
    ctx.fillRect(-m * (i % 2 ? 0.55 : 0.95), -1.2, m * (i % 2 ? 1.1 : 1.9), 2.4);
  }
  return aTextura(c, { color: true });
}

// --- Cabina --------------------------------------------------------------------

/** Botonera con pulsadores y testigos luminosos para las consolas laterales. */
export function texturaConsola({ ancho = 256, alto = 512, semilla = 3 } = {}) {
  const rnd = azar(semilla);
  const c = lienzo(ancho, alto);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0a0d11';
  ctx.fillRect(0, 0, ancho, alto);

  const colores = ['#ffb23d', '#3fd0ff', '#ff5a44', '#63e37a', '#f2f2f2'];
  const cols = 5, filas = 11;
  const cw = ancho / cols, ch = alto / filas;
  for (let f = 0; f < filas; f++) {
    // Algunas filas son pantallitas alargadas en vez de botones.
    if (f === 2 || f === 7) {
      ctx.fillStyle = '#06222c';
      ctx.fillRect(10, f * ch + 8, ancho - 20, ch - 16);
      ctx.strokeStyle = '#3fd0ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 14; x < ancho - 14; x += 6) {
        const yy = f * ch + ch / 2 + Math.sin(x * 0.12 + f) * (ch * 0.18) * rnd();
        if (x === 14) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
      continue;
    }
    for (let k = 0; k < cols; k++) {
      const x = k * cw + cw * 0.18, y = f * ch + ch * 0.2;
      const encendido = rnd() < 0.55;
      ctx.fillStyle = '#1b2028';
      ctx.fillRect(x - 2, y - 2, cw * 0.64 + 4, ch * 0.6 + 4);
      ctx.fillStyle = encendido ? colores[Math.floor(rnd() * colores.length)] : '#262c35';
      ctx.globalAlpha = encendido ? 0.55 + rnd() * 0.45 : 1;
      ctx.fillRect(x, y, cw * 0.64, ch * 0.6);
      ctx.globalAlpha = 1;
    }
  }
  return aTextura(c, { color: true, anisotropia: 4 });
}

/** Pantalla auxiliar de datos: rejilla, gráfica, medidores y líneas de texto simulado. */
export function texturaPantalla({ tam = 256, semilla = 9 } = {}) {
  const rnd = azar(semilla);
  const c = lienzo(tam, Math.round(tam * 0.7));
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  ctx.fillStyle = '#03131b';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(63,208,255,0.16)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 16) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 16) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  // Gráfica.
  ctx.strokeStyle = '#3fd0ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 8; x < W * 0.62; x += 5) {
    const y = H * 0.38 + Math.sin(x * 0.09) * 14 + (rnd() - 0.5) * 12;
    if (x === 8) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  // Medidores verticales.
  for (let i = 0; i < 5; i++) {
    const h = 12 + rnd() * (H * 0.5);
    ctx.fillStyle = i === 3 ? '#ffb23d' : '#63e37a';
    ctx.fillRect(W * 0.68 + i * 15, H * 0.62 - h, 9, h);
  }
  // Líneas de texto simulado.
  ctx.fillStyle = 'rgba(159,232,255,0.85)';
  for (let f = 0; f < 4; f++) {
    let x = 8;
    while (x < W - 30) {
      const w = 8 + rnd() * 26;
      ctx.fillRect(x, H * 0.7 + f * 11, w, 4);
      x += w + 6;
    }
  }
  ctx.strokeStyle = 'rgba(63,208,255,0.8)';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, W - 4, H - 4);
  return aTextura(c, { color: true, anisotropia: 4 });
}
