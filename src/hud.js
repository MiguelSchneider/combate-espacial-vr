// ---------------------------------------------------------------------------
// hud.js — HUD diegético (vive dentro de la cabina, no pegado a la cara).
//
// Elementos, de izquierda a derecha sobre el salpicadero:
//   - Barras 3D de ESCUDO y CASCO.
//   - Panel de datos: objetivos, cazas, velocidad, escudo del crucero y blanco.
//   - Radar 3D esférico: enemigos alrededor de la nave, en ejes de la cabina.
// Y flotando delante:
//   - Mira holográfica (con confirmación de impacto).
//   - Un anillo de cuatro arcos alrededor de la mira: velocidad (izquierda),
//     gases o altura sobre el suelo (derecha), escudo (arriba) y casco (abajo).
//   - Corchetes sobre el blanco actual, o una flecha si queda fuera de la vista.
//   - Carteles: avisos en cola (arriba), indicación continua con barra de
//     carga (abajo) y panel de mensajes (centro). Cada uno tiene su franja y
//     todo texto se ajusta a su caja: nunca se pisan ni se salen.
//   - En el planeta, un minimapa que se va descubriendo al volar, con una
//     flecha que señala siempre el castillo.
//
// Rendimiento: el radar son 1 Points + 2 LineSegments; los paneles son
// CanvasTexture que SOLO se redibujan cuando cambia su contenido.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';

const FUENTE = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const CIAN = '#7fe9ff';

// --- Radar ---
const RADAR_POS = [0.5, -0.265, -0.78]; // sobre la peana del salpicadero (player.js)
const RADAR_RADIO = 0.095; // metros
const RADAR_ALCANCE = 1500; // distancia real que corresponde al borde de la esfera
const RADAR_MAX = 40; // 1 (jugador) + 12 cazas + 9 módulos, con margen

// Color (lineal) de cada tipo de contacto en el radar.
const COLOR_RADAR = {
  jugador: [1, 1, 1],
  caza: [1, 0.22, 0.16],
  torreta: [1, 0.55, 0.1],
  generador: [0.2, 0.8, 1],
  puente: [1, 0.9, 0.25],
  nucleo: [1, 0.35, 0.9],
};
const NOMBRE = { caza: 'CAZA', torreta: 'TORRETA', generador: 'GENERADOR', puente: 'PUENTE', nucleo: 'NÚCLEO' };

// --- Indicador de blanco ---
const DIST_MARCA = 38; // los corchetes se dibujan a esta distancia de la cabina
const COS_FIJACION = Math.cos(0.3); // cono (~17°) en el que la mira "fija" un blanco
const COS_VISIBLE = Math.cos(0.7); // fuera de este cono se muestra la flecha

const CERO = new THREE.Vector3();
const ARRIBA = new THREE.Vector3(0, 1, 0);
const _qInv = new THREE.Quaternion();
const _l = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** Camino de un rectángulo de esquinas redondeadas. */
function caja(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}

/**
 * Pone la fuente más grande (hasta `px`) con la que `texto` cabe en `ancho`.
 * Es lo que garantiza que ningún cartel se salga de su caja.
 */
function ajustar(c, texto, ancho, px, peso = 600) {
  c.font = `${peso} ${px}px ${FUENTE}`;
  const w = c.measureText(texto).width;
  if (w > ancho) {
    px = Math.max(10, Math.floor((px * ancho) / w));
    c.font = `${peso} ${px}px ${FUENTE}`;
  }
  return px;
}

/** Parte un texto largo en dos líneas, por el separador más cercano al centro. */
function partir(texto) {
  let mejor = null;
  for (let i = 1; i < texto.length - 1; i++) {
    if (texto[i] !== ' ') continue;
    const previo = texto[i - 1];
    // Se prefiere cortar tras ':' o en '·' antes que en un espacio cualquiera.
    const peso = previo === ':' || previo === '·' || texto[i + 1] === '·' ? 6 : 0;
    const coste = Math.abs(i - texto.length / 2) - peso;
    if (!mejor || coste < mejor.coste) mejor = { i, coste };
  }
  if (!mejor) return [texto];
  return [texto.slice(0, mejor.i).replace(/\s*·$/, ''), texto.slice(mejor.i + 1).replace(/^·\s*/, '')];
}

/** Arco de `n` segmentos (con hueco entre ellos), ordenados de a0 a a1. */
function arco(r0, r1, a0, a1, n) {
  const v = [];
  const paso = (a1 - a0) / n;
  for (let i = 0; i < n; i++) {
    const t0 = a0 + paso * (i + 0.12);
    const t1 = a0 + paso * (i + 0.88);
    const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
    v.push(r0 * c0, r0 * s0, 0, r1 * c0, r1 * s0, 0, r1 * c1, r1 * s1, 0);
    v.push(r0 * c0, r0 * s0, 0, r1 * c1, r1 * s1, 0, r0 * c1, r0 * s1, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  return geo;
}

function crearLienzo(ancho, alto) {
  const canvas = document.createElement('canvas');
  canvas.width = ancho;
  canvas.height = alto;
  const textura = new THREE.CanvasTexture(canvas);
  textura.colorSpace = THREE.SRGBColorSpace;
  return { canvas, ctx: canvas.getContext('2d'), textura };
}

/** Plano con textura de canvas, pensado para elementos holográficos. */
function crearPlano(lienzo, ancho, alto, { aditivo = false, siempreVisible = false } = {}) {
  const malla = new THREE.Mesh(
    new THREE.PlaneGeometry(ancho, alto),
    new THREE.MeshBasicMaterial({ toneMapped: false,
      map: lienzo.textura,
      transparent: true,
      depthWrite: false,
      depthTest: !siempreVisible,
      blending: aditivo ? THREE.AdditiveBlending : THREE.NormalBlending,
    }),
  );
  if (siempreVisible) malla.renderOrder = 10;
  return malla;
}

/** Añade a `v` los segmentos de un círculo de radio r en el plano indicado. */
function circulo(v, r, plano, segmentos = 40) {
  for (let i = 0; i < segmentos; i++) {
    for (const k of [i, i + 1]) {
      const a = (k / segmentos) * Math.PI * 2;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      if (plano === 'xz') v.push(c, 0, s);
      else v.push(0, c, s); // plano 'yz'
    }
  }
}

export class Hud {
  /** @param {THREE.Group} nave grupo de la nave del jugador (el HUD se mueve con ella) */
  constructor(nave) {
    this._crearMira(nave);
    this._crearPanelEstado(nave);
    this._crearBarras(nave);
    this._crearRadar(nave);
    this._crearMarcaBlanco(nave);
    this._crearIndicadores(nave);
    this._crearAviso(nave);
    this._crearIndicacion(nave);
    this._crearMensaje(nave);
    this._crearDestello(nave);

    this._claveEstado = '';
    this._tAviso = 0;
    this._tMostrado = 0;
    this._textoAviso = '';
    this._colaAvisos = [];
    this._tIndicacion = 0;
    this._claveIndicacion = '';
    this._pendiente = { activa: false, texto: '', color: CIAN, pasos: -1 };
    this._minimapa = null;
    this._tImpacto = 0;
    this._tDestello = 0;
    this._tiempo = 0;

    /** Blanco actual (lo rellena actualizarRadar cada frame). */
    this.blanco = { ref: null, tipo: '', dist: 0, vida: 0, blindado: false };
    // Mejor candidato durante la pasada del radar.
    this._mejor = { ref: null, tipo: '', cos: 0, dist: 0, vida: 0, dir: new THREE.Vector3() };
  }

  // --- Mira ----------------------------------------------------------------

  _crearMira(nave) {
    const l = crearLienzo(256, 256);
    const c = l.ctx;
    c.strokeStyle = '#ffffff';
    c.fillStyle = '#ffffff';
    c.lineWidth = 5;
    c.beginPath();
    c.arc(128, 128, 78, 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = 6;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      c.beginPath();
      c.moveTo(128 + Math.cos(a) * 92, 128 + Math.sin(a) * 92);
      c.lineTo(128 + Math.cos(a) * 122, 128 + Math.sin(a) * 122);
      c.stroke();
    }
    c.beginPath();
    c.arc(128, 128, 6, 0, Math.PI * 2);
    c.fill();
    l.textura.needsUpdate = true;

    // Lejos (40 m) para minimizar el paralaje al mover la cabeza: así la mira
    // sigue marcando el punto donde convergen los cañones.
    this.mira = crearPlano(l, 2.3, 2.3, { aditivo: true, siempreVisible: true });
    this.mira.position.set(0, 0, -40);
    this.mira.material.color.set(CIAN);
    nave.add(this.mira);
  }

  // --- Panel de datos ------------------------------------------------------

  _crearPanelEstado(nave) {
    this._estado = crearLienzo(512, 256);
    const plano = crearPlano(this._estado, 0.62, 0.31);
    // Va montado en su carcasa del salpicadero (ver `monitor()` en player.js).
    plano.position.set(0, -0.403, -0.695);
    plano.rotation.x = -0.6;
    nave.add(plano);
  }

  _dibujarEstado(d) {
    const { ctx: c, canvas, textura } = this._estado;
    const W = canvas.width;
    const H = canvas.height;
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(3, 14, 22, 0.94)';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(127, 233, 255, 0.7)';
    c.lineWidth = 3;
    c.strokeRect(3, 3, W - 6, H - 6);
    c.textBaseline = 'middle';

    // --- Fila 1: dos fichas con su contador ---
    const ficha = (x, w, etiqueta, valor, color) => {
      caja(c, x, 14, w, 50, 10);
      c.fillStyle = 'rgba(127, 233, 255, 0.08)';
      c.fill();
      c.fillStyle = color;
      c.fillRect(x, 20, 5, 38);
      c.textAlign = 'left';
      ajustar(c, etiqueta, w - 92, 22, 600);
      c.fillText(etiqueta, x + 16, 40);
      c.textAlign = 'right';
      c.font = `800 36px ${FUENTE}`;
      c.fillText(String(valor), x + w - 14, 41);
    };
    ficha(16, 262, d.enPlaneta ? 'TORRETAS CASTILLO' : 'OBJETIVOS', d.objetivos, '#ffd27a');
    ficha(290, 206, 'CAZAS', d.cazas, '#ff9a8a');

    // --- Fila 2: estado de la misión, en una píldora de ancho completo ---
    let estado;
    let color;
    if (d.enPlaneta) {
      estado = d.nucleoExpuesto ? 'NÚCLEO EXPUESTO · ¡ATÁCALO!' : 'NÚCLEO BLINDADO';
      color = d.nucleoExpuesto ? '#8dff8d' : '#ff8a6a';
    } else if (d.meta) {
      estado = 'FASE 2 · SALTA AL PLANETA';
      color = '#ffd27a';
    } else {
      estado = d.escudoCrucero ? 'ESCUDO DEL CRUCERO ACTIVO' : 'ESCUDO DEL CRUCERO CAÍDO';
      color = d.escudoCrucero ? '#ff8a6a' : '#8dff8d';
    }
    caja(c, 16, 74, W - 32, 34, 17);
    c.globalAlpha = 0.16;
    c.fillStyle = color;
    c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.stroke();
    c.fillStyle = color;
    c.textAlign = 'center';
    ajustar(c, estado, W - 70, 22, 700);
    c.fillText(estado, W / 2, 92);

    // --- Blanco actual ---
    c.textAlign = 'left';
    c.font = `600 17px ${FUENTE}`;
    c.fillStyle = 'rgba(127, 233, 255, 0.75)';
    c.fillText('BLANCO', 20, 130);
    c.fillStyle = 'rgba(127, 233, 255, 0.3)';
    c.fillRect(96, 129, W - 116, 2);

    if (d.blancoTipo) {
      const hostil = d.blancoTipo === 'caza' || d.blancoTipo === 'torreta';
      const tono = hostil ? '#ff7a66' : d.blancoTipo === 'nucleo' ? '#ff7ae6' : '#7fe9ff';
      c.font = `800 36px ${FUENTE}`;
      c.fillStyle = tono;
      c.fillText(NOMBRE[d.blancoTipo], 20, 168);
      c.textAlign = 'right';
      c.fillStyle = '#ffffff';
      c.font = `700 32px ${FUENTE}`;
      c.fillText(`${d.blancoDist} m`, W - 20, 168);

      // Barra de integridad por segmentos (o aviso de blindaje).
      if (d.blancoBlindado) {
        caja(c, 20, 198, W - 40, 34, 8);
        c.fillStyle = '#2f6fd6';
        c.fill();
        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        const texto = d.enPlaneta ? 'BLINDADO · DESTRUYE LAS TORRETAS DEL CASTILLO' : 'BLINDADO · DESTRUYE LOS GENERADORES';
        ajustar(c, texto, W - 64, 20, 700);
        c.fillText(texto, W / 2, 216);
      } else {
        const SEG = 20;
        const ancho = (W - 40) / SEG;
        const llenos = Math.round((d.blancoVida / 100) * SEG);
        for (let i = 0; i < SEG; i++) {
          c.fillStyle = i < llenos ? tono : 'rgba(255, 255, 255, 0.12)';
          c.fillRect(20 + i * ancho, 202, ancho - 4, 26);
        }
      }
    } else {
      c.font = `500 24px ${FUENTE}`;
      c.fillStyle = 'rgba(255, 255, 255, 0.4)';
      c.fillText('— sin contacto —', 20, 178);
    }
    textura.needsUpdate = true;
  }

  // --- Barras 3D de escudo y casco -----------------------------------------

  _crearBarras(nave) {
    const grupo = new THREE.Group();
    // A la izquierda del panel de datos, en su propia carcasa.
    grupo.position.set(-0.52, -0.403, -0.695);
    grupo.rotation.x = -0.6;
    nave.add(grupo);

    // Fondo estático: marco, etiquetas y huecos de las barras (se dibuja una vez).
    const l = crearLienzo(256, 128);
    const c = l.ctx;
    c.fillStyle = 'rgba(3, 14, 22, 0.92)';
    c.fillRect(0, 0, 256, 128);
    c.strokeStyle = 'rgba(127, 233, 255, 0.7)';
    c.lineWidth = 3;
    c.strokeRect(2, 2, 252, 124);
    c.font = `700 22px ${FUENTE}`;
    c.textBaseline = 'middle';
    c.fillStyle = '#3fb8ff';
    c.fillText('ESC', 14, 37);
    c.fillStyle = '#5be37a';
    c.fillText('CAS', 14, 93);
    c.fillStyle = 'rgba(127, 233, 255, 0.12)';
    c.fillRect(76, 21, 168, 32);
    c.fillRect(76, 77, 168, 32);
    l.textura.needsUpdate = true;
    grupo.add(crearPlano(l, 0.36, 0.18));

    // Barras: cajas con el origen en su extremo izquierdo, para escalarlas en X.
    const ANCHO = 0.23;
    const geo = new THREE.BoxGeometry(ANCHO, 0.038, 0.012);
    geo.translate(ANCHO / 2, 0, 0.007);
    const crear = (y, color) => {
      const barra = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ toneMapped: false, color }));
      barra.position.set(-0.07, y, 0);
      grupo.add(barra);
      return barra;
    };
    this._barraEscudo = crear(0.04, 0x3fb8ff);
    this._barraCasco = crear(-0.04, 0x5be37a);
  }

  // --- Radar 3D esférico ---------------------------------------------------

  _crearRadar(nave) {
    const R = RADAR_RADIO;
    const grupo = new THREE.Group();
    grupo.position.fromArray(RADAR_POS);
    nave.add(grupo);

    // Cristal de la esfera.
    const cristal = new THREE.Mesh(
      new THREE.SphereGeometry(R, 20, 14),
      new THREE.MeshBasicMaterial({ toneMapped: false,
        color: 0x3fd0ff,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
    );
    grupo.add(cristal);

    // Retícula fija: ecuador, anillo de media distancia, meridiano y línea de proa.
    const v = [];
    circulo(v, R, 'xz');
    circulo(v, R * Math.SQRT1_2, 'xz'); // con escala de raíz, equivale a la mitad del alcance
    circulo(v, R, 'yz');
    v.push(0, 0, 0, 0, 0, -R);
    const geoReticula = new THREE.BufferGeometry();
    geoReticula.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    grupo.add(
      new THREE.LineSegments(
        geoReticula,
        new THREE.LineBasicMaterial({ toneMapped: false, color: 0x3fd0ff, transparent: true, opacity: 0.45 }),
      ),
    );

    // Contactos: un punto por enemigo (y uno blanco en el centro: tu nave).
    const geoPuntos = new THREE.BufferGeometry();
    this._radarPos = new THREE.BufferAttribute(new Float32Array(RADAR_MAX * 3), 3);
    this._radarCol = new THREE.BufferAttribute(new Float32Array(RADAR_MAX * 3), 3);
    this._radarPos.setUsage(THREE.DynamicDrawUsage);
    this._radarCol.setUsage(THREE.DynamicDrawUsage);
    geoPuntos.setAttribute('position', this._radarPos);
    geoPuntos.setAttribute('color', this._radarCol);
    geoPuntos.setDrawRange(0, 0);
    this._radarPuntos = new THREE.Points(
      geoPuntos,
      new THREE.PointsMaterial({ toneMapped: false, size: 0.011, vertexColors: true, depthTest: false }),
    );
    this._radarPuntos.frustumCulled = false;
    this._radarPuntos.renderOrder = 5;
    grupo.add(this._radarPuntos);

    // "Tallos": línea de cada contacto al plano del ecuador. Sin ellos es
    // imposible leer la altura de un punto dentro de una esfera.
    const geoTallos = new THREE.BufferGeometry();
    this._radarTallos = new THREE.BufferAttribute(new Float32Array(RADAR_MAX * 6), 3);
    this._radarTallos.setUsage(THREE.DynamicDrawUsage);
    geoTallos.setAttribute('position', this._radarTallos);
    geoTallos.setDrawRange(0, 0);
    this._radarLineas = new THREE.LineSegments(
      geoTallos,
      new THREE.LineBasicMaterial({ toneMapped: false, color: 0x9fe8ff, transparent: true, opacity: 0.5 }),
    );
    this._radarLineas.frustumCulled = false;
    grupo.add(this._radarLineas);

    this._nRadar = 0;
  }

  /**
   * Añade un contacto al radar y lo evalúa como candidato a blanco.
   * `_l` debe contener ya su posición relativa en ejes de la nave.
   */
  _contacto(ref, tipo, vidaFraccion) {
    const dist = _l.length() || 1;

    // Escala de raíz cuadrada: da resolución a lo cercano sin perder lo lejano.
    const r = RADAR_RADIO * Math.sqrt(Math.min(1, dist / RADAR_ALCANCE));
    const k = r / dist;
    const x = _l.x * k;
    const y = _l.y * k;
    const z = _l.z * k;

    const n = this._nRadar;
    if (n < RADAR_MAX) {
      const col = COLOR_RADAR[tipo];
      this._radarPos.setXYZ(n, x, y, z);
      this._radarCol.setXYZ(n, col[0], col[1], col[2]);
      this._radarTallos.setXYZ(n * 2, x, y, z);
      this._radarTallos.setXYZ(n * 2 + 1, x, 0, z);
      this._nRadar = n + 1;
    }

    // ¿Es el contacto más centrado en la mira hasta ahora?
    const cos = -_l.z / dist; // la proa es -Z
    if (cos > this._mejor.cos) this._fijar(ref, tipo, cos, dist, vidaFraccion);
  }

  _fijar(ref, tipo, cos, dist, vidaFraccion) {
    const m = this._mejor;
    m.ref = ref;
    m.tipo = tipo;
    m.cos = cos;
    m.dist = dist;
    m.vida = vidaFraccion;
    m.dir.copy(_l).divideScalar(dist);
  }

  /**
   * Actualiza el radar y elige el blanco actual. Llamar cada frame ANTES de
   * `actualizar()`, que es quien pinta los datos del blanco en el panel.
   * @param {import('./player.js').Jugador} jugador
   * @param {import('./enemies.js').Enemigos} enemigos
   */
  actualizarRadar(jugador, enemigos) {
    // Pasa de mundo a ejes de la nave: el radar gira con la cabina, así
    // "delante en el radar" es siempre "delante de tu morro".
    _qInv.copy(jugador.nave.quaternion).invert();

    this._nRadar = 0;
    const mejor = this._mejor;
    mejor.ref = null;
    mejor.cos = COS_FIJACION; // umbral mínimo para fijar con la mira

    // Tu propia nave, en el centro.
    _l.set(0, 0, 0);
    this._radarPos.setXYZ(0, 0, 0, 0);
    this._radarCol.setXYZ(0, 1, 1, 1);
    this._radarTallos.setXYZ(0, 0, 0, 0);
    this._radarTallos.setXYZ(1, 0, 0, 0);
    this._nRadar = 1;

    const cazas = enemigos.cazas;
    for (let i = 0; i < cazas.length; i++) {
      const c = cazas[i];
      if (!c.vivo) continue;
      _l.subVectors(c.pos, jugador.pos).applyQuaternion(_qInv);
      this._contacto(c, 'caza', c.vida / CFG.caza.vida);
    }

    const modulos = enemigos.modulos;
    for (let i = 0; i < modulos.length; i++) {
      const mod = modulos[i];
      if (!mod.vivo) continue;
      _l.subVectors(mod.pos, jugador.pos).applyQuaternion(_qInv);
      this._contacto(mod, mod.tipo, mod.vida / mod.vidaMax);
    }

    // Si la mira no apunta a nada, el blanco es el objetivo de misión más
    // cercano: generadores mientras haya escudo, después el puente.
    if (!mejor.ref) {
      // En la superficie, el blanco por defecto es el núcleo del castillo: su flecha guía hasta él.
      const buscado = enemigos.superficie ? 'nucleo' : enemigos.escudoActivo ? 'generador' : 'puente';
      let menor = Infinity;
      let elegido = null;
      for (let i = 0; i < modulos.length; i++) {
        const mod = modulos[i];
        if (!mod.vivo || mod.tipo !== buscado) continue;
        const d = mod.pos.distanceToSquared(jugador.pos);
        if (d < menor) {
          menor = d;
          elegido = mod;
        }
      }
      if (elegido) {
        _l.subVectors(elegido.pos, jugador.pos).applyQuaternion(_qInv);
        const dist = _l.length() || 1;
        this._fijar(elegido, elegido.tipo, -_l.z / dist, dist, elegido.vida / elegido.vidaMax);
      }
    }

    const n = this._nRadar;
    this._radarPuntos.geometry.setDrawRange(0, n);
    this._radarLineas.geometry.setDrawRange(0, n * 2);
    this._radarPos.needsUpdate = true;
    this._radarCol.needsUpdate = true;
    this._radarTallos.needsUpdate = true;

    // Publica el blanco y coloca su marca.
    const b = this.blanco;
    b.ref = mejor.ref;
    b.tipo = mejor.ref ? mejor.tipo : '';
    b.dist = mejor.dist;
    b.vida = mejor.vida;
    b.blindado = enemigos.superficie
      ? mejor.tipo === 'nucleo' && enemigos.superficie.nucleoBlindado
      : mejor.tipo === 'puente' && enemigos.escudoActivo;
    this._colocarMarca();
  }

  // --- Marca del blanco: corchetes o flecha --------------------------------

  _crearMarcaBlanco(nave) {
    // Corchetes de esquina.
    const l = crearLienzo(128, 128);
    const c = l.ctx;
    c.strokeStyle = '#ffffff';
    c.lineWidth = 8;
    const e = 6;
    const t = 34;
    for (const [x, y, dx, dy] of [[e, e, 1, 1], [128 - e, e, -1, 1], [e, 128 - e, 1, -1], [128 - e, 128 - e, -1, -1]]) {
      c.beginPath();
      c.moveTo(x + dx * t, y);
      c.lineTo(x, y);
      c.lineTo(x, y + dy * t);
      c.stroke();
    }
    l.textura.needsUpdate = true;
    this._corchetes = crearPlano(l, 1, 1, { aditivo: true, siempreVisible: true });
    this._corchetes.visible = false;
    nave.add(this._corchetes);

    // Flecha (triángulo que apunta hacia +Y) alrededor de la mira.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.27, -0.25, 0, 0.27, -0.25, 0, 0, 0.35, 0], 3),
    );
    this._flecha = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ toneMapped: false,
        color: 0xffffff,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this._flecha.renderOrder = 10;
    this._flecha.visible = false;
    nave.add(this._flecha);
  }

  _colocarMarca() {
    const b = this.blanco;
    const m = this._mejor;
    // Sin blanco, o con un panel de mensaje en pantalla: nada que marcar.
    if (!b.ref || !this.mira.visible) {
      this._corchetes.visible = false;
      this._flecha.visible = false;
      return;
    }

    const hostil = b.tipo === 'caza' || b.tipo === 'torreta';
    const color = hostil ? 0xff5a44 : 0x55ddff;
    const enVista = m.cos > COS_VISIBLE;

    this._corchetes.visible = enVista;
    this._flecha.visible = !enVista;

    if (enVista) {
      // Los corchetes se colocan en la línea de visión del blanco, a distancia
      // fija, y se escalan para abrazar su tamaño aparente.
      const radio = b.ref.radio || CFG.caza.radio;
      const lado = Math.max(1.6, Math.min(14, ((radio * 2.6) / b.dist) * DIST_MARCA));
      this._corchetes.position.copy(m.dir).multiplyScalar(DIST_MARCA);
      this._corchetes.scale.set(lado, lado, 1);
      // Orientado hacia el piloto (el origen local de la nave).
      _m.lookAt(CERO, this._corchetes.position, ARRIBA);
      this._corchetes.quaternion.setFromRotationMatrix(_m);
      this._corchetes.material.color.setHex(color);
    } else {
      // Flecha en un círculo alrededor de la mira, señalando hacia dónde virar.
      const a = Math.atan2(m.dir.y, m.dir.x);
      this._flecha.position.set(Math.cos(a) * 1.95, Math.sin(a) * 1.95, -40);
      this._flecha.rotation.z = a - Math.PI / 2;
      this._flecha.material.color.setHex(color);
    }
  }

  // --- Indicadores de vuelo: arcos a los lados de la mira -------------------

  _crearIndicadores(nave) {
    const grupo = new THREE.Group();
    grupo.position.set(0, 0, -40); // en el plano de la mira: sin paralaje
    nave.add(grupo);
    this._indicadores = grupo;

    const SEG = 22;
    const G = Math.PI / 180;
    const crearArco = (a0, a1, color) => {
      const material = (opacidad) =>
        new THREE.MeshBasicMaterial({
          toneMapped: false, color, transparent: true, opacity: opacidad, side: THREE.DoubleSide,
          depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
        });
      // Pista tenue (siempre entera) y, encima, los segmentos encendidos.
      const pista = new THREE.Mesh(arco(3.9, 4.4, a0, a1, SEG), material(0.16));
      const lleno = new THREE.Mesh(arco(3.9, 4.4, a0, a1, SEG), material(0.95));
      pista.renderOrder = 10;
      lleno.renderOrder = 11;
      lleno.frustumCulled = false;
      grupo.add(pista, lleno);
      return lleno;
    };
    // Los cuatro forman un anillo alrededor de la mira. Los laterales se
    // llenan de abajo arriba; escudo (arriba) y casco (abajo), de izquierda a derecha.
    this._arcoVel = crearArco(216 * G, 144 * G, 0x7fe9ff);
    this._arcoDer = crearArco(-36 * G, 36 * G, 0x8dff8d);
    this._arcoEscudo = crearArco(127 * G, 53 * G, 0x3fb8ff);
    this._arcoCasco = crearArco(233 * G, 307 * G, 0x5be37a);
    this._segArco = SEG;

    const crearLectura = (x, y, ancho = 3.0) => {
      const l = crearLienzo(256, 96);
      const plano = crearPlano(l, ancho, ancho * 0.375, { siempreVisible: true });
      plano.position.set(x, y, 0);
      grupo.add(plano);
      return l;
    };
    // Velocidad y gases, por fuera de sus arcos; escudo y casco, por dentro del anillo.
    this._lecturaVel = crearLectura(-5.75, 0);
    this._lecturaDer = crearLectura(5.75, 0);
    this._lecturaEscudo = crearLectura(0, 3.05, 2.5);
    this._lecturaCasco = crearLectura(0, -3.05, 2.5);
    this._claveVel = '';
    this._claveDer = '';
    this._claveEscudo = '';
    this._claveCasco = '';
  }

  _dibujarLectura(l, etiqueta, valor, unidad, color) {
    const { ctx: c, canvas, textura } = l;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.lineJoin = 'round';
    const texto = (t, y) => {
      c.lineWidth = 6;
      c.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      c.strokeText(t, 128, y);
      c.fillText(t, 128, y);
    };
    c.fillStyle = color;
    c.font = `800 50px ${FUENTE}`;
    texto(valor, 34);
    c.font = `700 25px ${FUENTE}`;
    c.globalAlpha = 0.9;
    texto(`${etiqueta} · ${unidad}`, 78);
    c.globalAlpha = 1;
    textura.needsUpdate = true;
  }

  _actualizarIndicadores(d) {
    const J = CFG.jugador;
    this._indicadores.visible = this.mira.visible;
    if (!this.mira.visible) return;

    // Velocidad: segmentos encendidos + lectura numérica.
    const fVel = Math.max(0, Math.min(1, (d.rapidez - J.rapidezMin) / (J.rapidezMax - J.rapidezMin)));
    const nVel = Math.max(1, Math.round(fVel * this._segArco));
    this._arcoVel.geometry.setDrawRange(0, nVel * 6);
    const rapido = fVel > 0.86;
    this._arcoVel.material.color.setHex(rapido ? 0xffb040 : 0x7fe9ff);
    const rapidez = Math.round(d.rapidez / 5) * 5;
    let clave = `${rapidez}|${rapido}`;
    if (clave !== this._claveVel) {
      this._claveVel = clave;
      this._dibujarLectura(this._lecturaVel, 'VEL', String(rapidez), 'm/s', rapido ? '#ffb040' : CIAN);
    }

    // A la derecha: altura sobre el suelo en el planeta, palanca de gases en órbita.
    let fDer;
    let valor;
    let etiqueta;
    let unidad;
    let color = '#8dff8d';
    let hex = 0x8dff8d;
    if (d.enPlaneta) {
      const altura = Math.max(0, Math.round(d.altitud / 10) * 10);
      fDer = Math.min(1, altura / 600);
      valor = String(altura);
      etiqueta = 'ALT';
      unidad = 'm';
      if (altura < 60) {
        color = '#ff6a5a';
        hex = 0xff4a3a;
      }
      // Demasiado bajo: el arco parpadea.
      this._arcoDer.visible = altura >= 60 || Math.sin(this._tiempo * 14) > -0.2;
    } else {
      fDer = Math.max(0, Math.min(1, d.potencia || 0));
      valor = String(Math.round(fDer * 20) * 5);
      etiqueta = 'GAS';
      unidad = '%';
      this._arcoDer.visible = true;
    }
    this._arcoDer.geometry.setDrawRange(0, Math.max(1, Math.round(fDer * this._segArco)) * 6);
    this._arcoDer.material.color.setHex(hex);
    clave = `${etiqueta}|${valor}|${color}`;
    if (clave !== this._claveDer) {
      this._claveDer = clave;
      this._dibujarLectura(this._lecturaDer, etiqueta, valor, unidad, color);
    }

    // Escudo (arriba): azul; sin escudo, la lectura pasa a rojo.
    const fEscudo = Math.max(0, Math.min(1, d.escudo / J.escudoMax));
    this._arcoEscudo.geometry.setDrawRange(0, Math.round(fEscudo * this._segArco) * 6);
    const escudo = Math.round(fEscudo * 100);
    clave = `${escudo}`;
    if (clave !== this._claveEscudo) {
      this._claveEscudo = clave;
      this._dibujarLectura(this._lecturaEscudo, 'ESCUDO', String(escudo), '%', escudo > 0 ? '#5cc6ff' : '#ff6a5a');
    }

    // Casco (abajo): verde, ámbar por debajo del 60 % y rojo parpadeante por debajo del 35 %.
    const fCasco = Math.max(0, Math.min(1, d.casco / J.cascoMax));
    const nivel = fCasco < 0.35 ? 2 : fCasco < 0.6 ? 1 : 0;
    this._arcoCasco.geometry.setDrawRange(0, Math.round(fCasco * this._segArco) * 6);
    this._arcoCasco.material.color.setHex([0x5be37a, 0xffb040, 0xff4a3a][nivel]);
    this._arcoCasco.visible = nivel < 2 || Math.sin(this._tiempo * 12) > -0.3;
    const casco = Math.round(fCasco * 100);
    clave = `${casco}|${nivel}`;
    if (clave !== this._claveCasco) {
      this._claveCasco = clave;
      this._dibujarLectura(this._lecturaCasco, 'CASCO', String(casco), '%', ['#7dff9a', '#ffb040', '#ff6a5a'][nivel]);
    }
  }

  // --- Avisos: carteles breves, en cola -------------------------------------

  _crearAviso(nave) {
    this._aviso = crearLienzo(1024, 168);
    this._planoAviso = crearPlano(this._aviso, 3.3, 0.54, { siempreVisible: true });
    this._planoAviso.position.set(0, 0.9, -5);
    this._planoAviso.renderOrder = 12;
    this._planoAviso.visible = false;
    nave.add(this._planoAviso);
  }

  /**
   * Muestra un cartel durante `segundos`. Si ya hay otro recién salido, espera
   * su turno en una cola corta: ningún aviso pisa al anterior.
   */
  aviso(texto, segundos = 3, color = '#ffd27a') {
    if (texto === this._textoAviso && this._tAviso > 0) {
      this._tAviso = Math.max(this._tAviso, segundos); // mismo texto: solo renueva el tiempo
      return;
    }
    const cola = this._colaAvisos;
    for (let i = 0; i < cola.length; i++) if (cola[i].texto === texto) return;
    if (this._tAviso > 0 && this._tMostrado < 1.6) {
      if (cola.length >= 3) cola.shift();
      cola.push({ texto, segundos, color });
      return;
    }
    this._mostrarAviso(texto, segundos, color);
  }

  _mostrarAviso(texto, segundos, color) {
    this._tAviso = segundos;
    this._tMostrado = 0;
    this._textoAviso = texto;
    this._planoAviso.visible = true;

    const { ctx: c, canvas, textura } = this._aviso;
    const W = canvas.width;
    const H = canvas.height;
    c.clearRect(0, 0, W, H);
    c.textBaseline = 'middle';
    c.textAlign = 'center';

    // Una línea si cabe a buen tamaño; si no, dos. Y siempre ajustado al ancho.
    const ANCHO_TEXTO = W - 190;
    let lineas = [texto];
    c.font = `700 46px ${FUENTE}`;
    // Encoger un poco es preferible a partir; se parte solo si quedaría pequeño.
    if (c.measureText(texto).width * (34 / 46) > ANCHO_TEXTO) lineas = partir(texto);
    let px = lineas.length > 1 ? 40 : 46;
    let ancho = 0;
    for (const linea of lineas) px = Math.min(px, ajustar(c, linea, ANCHO_TEXTO, px, 700));
    c.font = `700 ${px}px ${FUENTE}`;
    for (const linea of lineas) ancho = Math.max(ancho, c.measureText(linea).width);

    // Caja a la medida del texto, con una pastilla de color y su icono.
    const alto = lineas.length > 1 ? 136 : 92;
    const w = ancho + 150;
    const x = (W - w) / 2;
    const y = (H - alto) / 2;
    caja(c, x, y, w, alto, 20);
    c.fillStyle = 'rgba(3, 12, 22, 0.84)';
    c.fill();
    c.strokeStyle = color;
    c.lineWidth = 3;
    c.globalAlpha = 0.85;
    c.stroke();
    c.globalAlpha = 1;
    caja(c, x + 12, y + 12, 68, alto - 24, 12);
    c.fillStyle = color;
    c.fill();
    this._icono(c, x + 46, H / 2, color);

    c.fillStyle = color;
    const cx = x + 92 + (w - 104) / 2;
    lineas.forEach((linea, i) => c.fillText(linea, cx, H / 2 + (i - (lineas.length - 1) / 2) * (px + 12)));
    textura.needsUpdate = true;
  }

  /** Icono oscuro sobre la pastilla: alerta (rojo), hecho (verde) o información. */
  _icono(c, x, y, color) {
    c.strokeStyle = '#06131c';
    c.fillStyle = '#06131c';
    c.lineWidth = 7;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    if (color === '#ff8a6a') {
      c.moveTo(x, y - 22);
      c.lineTo(x + 24, y + 20);
      c.lineTo(x - 24, y + 20);
      c.closePath();
      c.stroke();
      c.fillRect(x - 3, y - 6, 6, 14);
    } else if (color === '#8dff8d') {
      c.moveTo(x - 20, y + 2);
      c.lineTo(x - 6, y + 16);
      c.lineTo(x + 20, y - 16);
      c.stroke();
    } else {
      c.moveTo(x, y - 22);
      c.lineTo(x + 20, y);
      c.lineTo(x, y + 22);
      c.lineTo(x - 20, y);
      c.closePath();
      c.stroke();
      c.fillRect(x - 4, y - 4, 8, 8);
    }
  }

  // --- Indicación continua (bajo la mira), con barra de carga ----------------

  _crearIndicacion(nave) {
    this._indicacion = crearLienzo(1024, 128);
    this._planoIndicacion = crearPlano(this._indicacion, 2.5, 0.3125, { siempreVisible: true });
    this._planoIndicacion.position.set(0, -0.8, -5);
    this._planoIndicacion.renderOrder = 12;
    this._planoIndicacion.visible = false;
    nave.add(this._planoIndicacion);
  }

  /**
   * Texto que se mantiene mientras se siga llamando cada frame (por ejemplo,
   * "mantén el gatillo"). `progreso` 0..1 añade una barra de carga; null, no.
   */
  indicacion(texto, color = CIAN, progreso = null) {
    // Solo se anota: si en un frame llegan dos, gana la última y se dibuja una vez.
    const p = this._pendiente;
    p.activa = true;
    p.texto = texto;
    p.color = color;
    p.pasos = progreso === null ? -1 : Math.round(Math.min(1, progreso) * 24);
  }

  _dibujarIndicacion(texto, color, pasos) {
    this._tIndicacion = 0.3;
    this._planoIndicacion.visible = true;
    const clave = `${texto}|${color}|${pasos}`;
    if (clave === this._claveIndicacion) return;
    this._claveIndicacion = clave;

    const { ctx: c, canvas, textura } = this._indicacion;
    const W = canvas.width;
    const H = canvas.height;
    c.clearRect(0, 0, W, H);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    const y = pasos < 0 ? H / 2 : 42;
    ajustar(c, texto, W - 60, 46, 700);
    c.lineWidth = 9;
    c.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    c.strokeText(texto, W / 2, y);
    c.fillStyle = color;
    c.fillText(texto, W / 2, y);

    if (pasos >= 0) {
      const N = 24;
      const ancho = 22;
      const x0 = (W - N * ancho) / 2;
      caja(c, x0 - 10, 80, N * ancho + 16, 36, 10);
      c.fillStyle = 'rgba(3, 12, 22, 0.8)';
      c.fill();
      for (let i = 0; i < N; i++) {
        c.fillStyle = i < pasos ? color : 'rgba(255, 255, 255, 0.14)';
        c.fillRect(x0 + i * ancho, 88, ancho - 5, 20);
      }
    }
    textura.needsUpdate = true;
  }

  // --- Minimapa (solo en el planeta) -----------------------------------------

  /**
   * Monta el minimapa sobre la textura de terreno explorado del planeta.
   * @param {THREE.Group} nave
   * @param {{textura: THREE.Texture, celdas: number, metros: number}} mapa
   */
  crearMinimapa(nave, mapa) {
    const RADIO = 0.118; // metros en la cabina
    const ALCANCE = 64; // columnas de terreno del centro al borde
    const grupo = new THREE.Group();
    // Flotando sobre las barras de escudo, a la izquierda, girado hacia el piloto.
    grupo.position.set(-0.5, -0.165, -0.8);
    grupo.rotation.order = 'YXZ';
    grupo.rotation.y = 0.56;
    grupo.rotation.x = -0.17;
    grupo.visible = false;
    nave.add(grupo);

    // El terreno: un disco cuyo shader lee la textura centrada en la nave y
    // girada con su rumbo (arriba = hacia donde apunta el morro).
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uMapa: { value: mapa.textura },
        uCentro: { value: new THREE.Vector2() },
        uDir: { value: new THREE.Vector2(0, -1) },
        uRadio: { value: ALCANCE },
        uCeldas: { value: mapa.celdas },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uMapa;
        uniform vec2 uCentro;
        uniform vec2 uDir;
        uniform float uRadio;
        uniform float uCeldas;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          vec2 der = vec2(-uDir.y, uDir.x);
          vec2 celda = uCentro + (der * p.x + uDir * p.y) * uRadio;
          vec4 t = texture2D(uMapa, celda / uCeldas);
          // Sin explorar: fondo oscuro con una cuadrícula tenue.
          vec2 g = abs(fract(celda / 8.0) - 0.5);
          float rejilla = step(0.45, max(g.x, g.y));
          vec3 fondo = vec3(0.015, 0.05, 0.075) + rejilla * vec3(0.02, 0.07, 0.09);
          vec3 color = mix(fondo, t.rgb, t.a);
          // Anillo de media distancia y borde luminoso.
          color += vec3(0.3, 0.9, 1.0) * 0.22 * (1.0 - smoothstep(0.0, 0.014, abs(r - 0.5)));
          float borde = smoothstep(0.92, 0.955, r);
          color = mix(color, vec3(0.5, 0.92, 1.0), borde);
          gl_FragColor = vec4(color, mix(0.93, 1.0, borde));
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const disco = new THREE.Mesh(new THREE.PlaneGeometry(RADIO * 2, RADIO * 2), material);
    disco.renderOrder = 6;
    grupo.add(disco);

    const triangulo = (ancho, alto, color) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([-ancho / 2, -alto / 2, 0, ancho / 2, -alto / 2, 0, 0, alto / 2, 0], 3),
      );
      const malla = new THREE.Mesh(
        geo,
        // transparent: así se pinta después del disco (que también lo es), respetando renderOrder
        new THREE.MeshBasicMaterial({ toneMapped: false, color, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
      );
      malla.renderOrder = 8;
      grupo.add(malla);
      return malla;
    };

    // Tu nave: en el centro, siempre mirando hacia arriba (borde negro para que resalte).
    triangulo(0.021, 0.027, 0x000000).renderOrder = 8;
    triangulo(0.014, 0.019, 0xffffff).renderOrder = 9;

    // El castillo: un rombo cuando entra en el mapa y una flecha en el borde, siempre.
    const rombo = new THREE.Mesh(
      new THREE.CircleGeometry(0.011, 4),
      new THREE.MeshBasicMaterial({ toneMapped: false, color: 0xff4fe0, transparent: true, depthTest: false, depthWrite: false }),
    );
    rombo.renderOrder = 8;
    grupo.add(rombo);
    const flechaBorde = triangulo(0.034, 0.03, 0x000000);
    const flecha = triangulo(0.024, 0.021, 0xff4fe0);
    flecha.renderOrder = 9;

    // Torretas y cazas dentro del alcance.
    const MAX = 40;
    const geoPuntos = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3);
    const col = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    col.setUsage(THREE.DynamicDrawUsage);
    geoPuntos.setAttribute('position', pos);
    geoPuntos.setAttribute('color', col);
    geoPuntos.setDrawRange(0, 0);
    const puntos = new THREE.Points(
      geoPuntos,
      new THREE.PointsMaterial({ toneMapped: false, size: 0.012, vertexColors: true, transparent: true, depthTest: false }),
    );
    puntos.frustumCulled = false;
    puntos.renderOrder = 7;
    grupo.add(puntos);

    // Norte: una "N" que recorre el borde.
    const lN = crearLienzo(64, 64);
    lN.ctx.font = `800 46px ${FUENTE}`;
    lN.ctx.textAlign = 'center';
    lN.ctx.textBaseline = 'middle';
    lN.ctx.lineWidth = 8;
    lN.ctx.strokeStyle = '#03101a';
    lN.ctx.strokeText('N', 32, 34);
    lN.ctx.fillStyle = '#ffffff';
    lN.ctx.fillText('N', 32, 34);
    lN.textura.needsUpdate = true;
    const norte = crearPlano(lN, 0.026, 0.026, { siempreVisible: true });
    grupo.add(norte);

    // Rótulo con la distancia al castillo.
    const rotulo = crearLienzo(256, 56);
    const planoRotulo = crearPlano(rotulo, RADIO * 2.1, RADIO * 2.1 * (56 / 256), { siempreVisible: true });
    planoRotulo.position.set(0, -RADIO - 0.036, 0);
    grupo.add(planoRotulo);

    this._minimapa = {
      grupo, material, rombo, flecha, flechaBorde, puntos, pos, col, norte, rotulo,
      radio: RADIO, alcance: ALCANCE, metros: mapa.metros, celdas: mapa.celdas, max: MAX,
      dir: new THREE.Vector2(0, -1), claveRotulo: '',
    };
  }

  /**
   * Coloca todo lo que va sobre el minimapa. Llamar cada frame.
   * @param {boolean} visible solo se muestra en la superficie
   */
  actualizarMinimapa(visible, jugador, planeta, enemigos) {
    const mm = this._minimapa;
    if (!mm) return;
    mm.grupo.visible = visible;
    if (!visible) return;

    // Rumbo: la proyección del morro sobre el suelo (si vuela en vertical, se conserva el último).
    const a = jugador.adelante;
    const largo = Math.hypot(a.x, a.z);
    if (largo > 0.15) mm.dir.set(a.x / largo, a.z / largo);
    const dx = mm.dir.x;
    const dz = mm.dir.y;
    const p = jugador.pos;
    const u = mm.material.uniforms;
    const n = mm.celdas;
    u.uDir.value.copy(mm.dir);
    u.uCentro.value.set((((p.x / mm.metros) % n) + n) % n, (((p.z / mm.metros) % n) + n) % n);

    // De metros del mundo a coordenadas del disco: x = derecha, y = hacia el morro.
    const k = mm.radio / (mm.alcance * mm.metros);
    const R = mm.radio;

    // Castillo.
    const c = planeta.posCastillo;
    let rx = c.x - p.x;
    let rz = c.z - p.z;
    const dist = Math.hypot(rx, rz);
    let mx = (rx * -dz + rz * dx) * k;
    let my = (rx * dx + rz * dz) * k;
    const lejos = Math.hypot(mx, my);
    const pulso = 1 + 0.18 * Math.sin(this._tiempo * 6);
    mm.rombo.visible = lejos < R * 0.9;
    if (mm.rombo.visible) {
      mm.rombo.position.set(mx, my, 0);
      mm.rombo.scale.setScalar(pulso);
    }
    const ang = Math.atan2(my, mx);
    const rBorde = R * 1.1;
    for (const f of [mm.flecha, mm.flechaBorde]) {
      f.position.set(Math.cos(ang) * rBorde, Math.sin(ang) * rBorde, 0);
      f.rotation.z = ang - Math.PI / 2;
      f.scale.setScalar(pulso);
    }

    // Norte (-Z del mundo).
    mm.norte.position.set(-dx * R * 0.8, -dz * R * 0.8, 0);

    // Contactos.
    let m = 0;
    const poner = (pos, r, g, b) => {
      if (m >= mm.max) return;
      rx = pos.x - p.x;
      rz = pos.z - p.z;
      mx = (rx * -dz + rz * dx) * k;
      my = (rx * dx + rz * dz) * k;
      if (mx * mx + my * my > R * R * 0.86) return;
      mm.pos.setXYZ(m, mx, my, 0);
      mm.col.setXYZ(m, r, g, b);
      m++;
    };
    const torretas = planeta.torretas;
    for (let i = 0; i < torretas.length; i++) if (torretas[i].vivo) poner(torretas[i].pos, 1, 0.5, 0.05);
    const cazas = enemigos.cazas;
    for (let i = 0; i < cazas.length; i++) if (cazas[i].vivo) poner(cazas[i].pos, 1, 0.1, 0.1);
    mm.puntos.geometry.setDrawRange(0, m);
    mm.pos.needsUpdate = true;
    mm.col.needsUpdate = true;

    // Rótulo: solo se redibuja al cambiar la distancia ya redondeada.
    const texto = dist < 1000 ? `CASTILLO  ${Math.round(dist / 20) * 20} m` : `CASTILLO  ${(dist / 1000).toFixed(1)} km`;
    if (texto !== mm.claveRotulo) {
      mm.claveRotulo = texto;
      const { ctx: cv, canvas, textura } = mm.rotulo;
      cv.clearRect(0, 0, canvas.width, canvas.height);
      caja(cv, 2, 2, canvas.width - 4, canvas.height - 4, 14);
      cv.fillStyle = 'rgba(3, 12, 22, 0.86)';
      cv.fill();
      cv.strokeStyle = '#ff4fe0';
      cv.lineWidth = 3;
      cv.stroke();
      cv.fillStyle = '#ff9af0';
      cv.textAlign = 'center';
      cv.textBaseline = 'middle';
      ajustar(cv, texto, canvas.width - 24, 28, 700);
      cv.fillText(texto, canvas.width / 2, canvas.height / 2 + 1);
      textura.needsUpdate = true;
    }
  }

  // --- Panel de mensajes (inicio / fin) ------------------------------------

  _crearMensaje(nave) {
    this._mensaje = crearLienzo(1024, 512);
    this._planoMensaje = crearPlano(this._mensaje, 2.0, 1.0, { siempreVisible: true });
    this._planoMensaje.position.set(0, 0.12, -2.4);
    this._planoMensaje.visible = false;
    nave.add(this._planoMensaje);
  }

  /**
   * @param {string} titulo
   * @param {string[]} lineas texto principal
   * @param {string} [color]
   * @param {string[]} [pie] líneas pequeñas al final (por ejemplo, los controles)
   */
  mostrarMensaje(titulo, lineas, color = CIAN, pie = []) {
    const { ctx: c, canvas, textura } = this._mensaje;
    const W = canvas.width;
    const H = canvas.height;
    const ANCHO = W - 110; // ningún texto pasa de aquí: se encoge lo necesario
    c.clearRect(0, 0, W, H);

    // Fondo con degradado, marco fino y escuadras en las esquinas.
    const fondo = c.createLinearGradient(0, 0, 0, H);
    fondo.addColorStop(0, 'rgba(6, 26, 40, 0.9)');
    fondo.addColorStop(1, 'rgba(2, 9, 16, 0.9)');
    caja(c, 8, 8, W - 16, H - 16, 26);
    c.fillStyle = fondo;
    c.fill();
    c.strokeStyle = color;
    c.globalAlpha = 0.45;
    c.lineWidth = 3;
    c.stroke();
    c.globalAlpha = 1;
    c.lineWidth = 8;
    c.lineCap = 'round';
    const e = 22;
    const t = 64;
    for (const [x, y, dx, dy] of [[e, e, 1, 1], [W - e, e, -1, 1], [e, H - e, 1, -1], [W - e, H - e, -1, -1]]) {
      c.beginPath();
      c.moveTo(x + dx * t, y);
      c.lineTo(x, y);
      c.lineTo(x, y + dy * t);
      c.stroke();
    }

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = color;
    const yTitulo = pie.length ? 78 : 118;
    const pxTitulo = ajustar(c, titulo, ANCHO, pie.length ? 66 : 82, 800);
    c.fillText(titulo, W / 2, yTitulo);
    // Subrayado del título, a su mismo ancho.
    const wTitulo = c.measureText(titulo).width;
    c.fillRect((W - wTitulo) / 2, yTitulo + pxTitulo * 0.62, wTitulo, 4);

    // Cuerpo: las líneas que acaban en acción ("Pulsa...") van resaltadas.
    const y0 = pie.length ? 164 : 240;
    const paso = pie.length ? 46 : 64;
    lineas.forEach((linea, i) => {
      const accion = /^Pulsa/.test(linea);
      c.fillStyle = accion ? color : '#ffffff';
      ajustar(c, linea, ANCHO, pie.length ? 33 : 40, accion ? 700 : 500);
      c.fillText(linea, W / 2, y0 + i * paso);
    });

    // Pie en letra pequeña, alineado al borde inferior.
    c.fillStyle = 'rgba(190, 235, 255, 0.92)';
    pie.forEach((linea, i) => {
      ajustar(c, linea, ANCHO, 25, 500);
      c.fillText(linea, W / 2, H - 44 - (pie.length - 1 - i) * 33);
    });

    textura.needsUpdate = true;
    this._planoMensaje.visible = true;
    this.mira.visible = false;
  }

  ocultarMensaje() {
    this._planoMensaje.visible = false;
    this.mira.visible = true;
  }

  // --- Señales de combate --------------------------------------------------

  _crearDestello(nave) {
    // Esfera vista por dentro que tiñe de rojo todo el campo de visión un instante.
    this._destello = new THREE.Mesh(
      new THREE.SphereGeometry(2.5, 12, 8),
      new THREE.MeshBasicMaterial({ toneMapped: false,
        color: 0xff2010,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this._destello.renderOrder = 20;
    this._destello.visible = false;
    nave.add(this._destello);
  }

  /** Destello rojo de daño recibido. `fuerza` 0..1. */
  destello(fuerza = 1) {
    this._tDestello = Math.max(this._tDestello, 0.15 + 0.25 * fuerza);
    this._destello.visible = true;
  }

  /** La mira parpadea en naranja al confirmar un impacto propio. */
  marcarImpacto() {
    this._tImpacto = 0.12;
    this.mira.material.color.set('#ffb040');
  }

  // --- Ciclo ---------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{escudo:number, casco:number, objetivos:number, cazas:number,
   *          rapidez:number, potencia:number, escudoCrucero:boolean}} d
   */
  actualizar(dt, d) {
    this._tiempo += dt;

    // Barras 3D: se escalan cada frame (es gratis: solo cambia una matriz).
    const fEscudo = Math.max(0, d.escudo / CFG.jugador.escudoMax);
    const fCasco = Math.max(0, d.casco / CFG.jugador.cascoMax);
    this._barraEscudo.scale.x = Math.max(0.001, fEscudo);
    this._barraCasco.scale.x = Math.max(0.001, fCasco);
    // Casco crítico: la barra pasa a rojo y parpadea.
    const critico = fCasco < 0.35;
    this._barraCasco.material.color.setHex(critico ? 0xff4a3a : 0x5be37a);
    this._barraCasco.visible = !critico || Math.sin(this._tiempo * 12) > -0.3;

    // Panel de datos: se redibuja solo si cambia algún valor ya redondeado.
    const b = this.blanco;
    const blancoDist = Math.round(b.dist / 20) * 20;
    const blancoVida = Math.ceil(b.vida * 20) * 5;
    const enPlaneta = !!d.enPlaneta;
    const clave =
      `${d.objetivos}|${d.cazas}|${d.escudoCrucero}|` +
      `${b.tipo}|${blancoDist}|${blancoVida}|${b.blindado}|${enPlaneta}|${d.nucleoExpuesto}|${d.meta || 0}`;
    if (clave !== this._claveEstado) {
      this._claveEstado = clave;
      this._dibujarEstado({
        objetivos: d.objetivos,
        cazas: d.cazas,
        escudoCrucero: d.escudoCrucero,
        enPlaneta,
        nucleoExpuesto: !!d.nucleoExpuesto,
        meta: d.meta || 0,
        blancoTipo: b.tipo,
        blancoDist,
        blancoVida,
        blancoBlindado: b.blindado,
      });
    }

    this._actualizarIndicadores(d);

    // Con el panel de mensajes en pantalla, avisos e indicación se apartan
    // (uno por encima y otro por debajo) para no taparlo.
    const conPanel = this._planoMensaje.visible;
    this._planoAviso.position.y = conPanel ? 1.62 : 0.9;
    this._planoIndicacion.position.y = conPanel ? -1.05 : -0.8;

    // Avisos: el actual aparece y se va con un fundido; si hay cola, cede el turno.
    if (this._tAviso > 0) {
      this._tAviso -= dt;
      this._tMostrado += dt;
      const cola = this._colaAvisos;
      if (cola.length > 0 && (this._tAviso <= 0 || this._tMostrado >= 1.6)) {
        const s = cola.shift();
        this._mostrarAviso(s.texto, s.segundos, s.color);
      } else if (this._tAviso <= 0) {
        this._planoAviso.visible = false;
      }
      const f = Math.min(1, this._tMostrado / 0.14, Math.max(0, this._tAviso) / 0.25);
      this._planoAviso.material.opacity = f;
      this._planoAviso.scale.set(0.92 + 0.08 * f, 0.6 + 0.4 * Math.min(1, this._tMostrado / 0.14), 1);
    }

    const pend = this._pendiente;
    if (pend.activa) {
      pend.activa = false;
      this._dibujarIndicacion(pend.texto, pend.color, pend.pasos);
    } else if (this._tIndicacion > 0) {
      this._tIndicacion -= dt;
      if (this._tIndicacion <= 0) this._planoIndicacion.visible = false;
    }

    if (this._tImpacto > 0) {
      this._tImpacto -= dt;
      if (this._tImpacto <= 0) this.mira.material.color.set(CIAN);
    }

    if (this._tDestello > 0) {
      this._tDestello -= dt;
      this._destello.material.opacity = Math.max(0, Math.min(0.4, this._tDestello * 1.4));
      if (this._tDestello <= 0) this._destello.visible = false;
    }
  }
}
