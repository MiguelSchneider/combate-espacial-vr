// ---------------------------------------------------------------------------
// hud.js — HUD diegético (vive dentro de la cabina, no pegado a la cara).
//
// Elementos, de izquierda a derecha sobre el salpicadero:
//   - Barras 3D de ESCUDO y CASCO.
//   - Panel de datos: objetivos, cazas, velocidad, escudo del crucero y blanco.
//   - Radar 3D esférico: enemigos alrededor de la nave, en ejes de la cabina.
// Y flotando delante:
//   - Mira holográfica (con confirmación de impacto).
//   - Corchetes sobre el blanco actual, o una flecha si queda fuera de la vista.
//   - Línea de avisos, panel de mensajes y destello rojo de daño.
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
    this._crearAviso(nave);
    this._crearMensaje(nave);
    this._crearDestello(nave);

    this._claveEstado = '';
    this._tAviso = 0;
    this._textoAviso = '';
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
    c.fillStyle = 'rgba(3, 14, 22, 0.92)';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(127, 233, 255, 0.7)';
    c.lineWidth = 3;
    c.strokeRect(3, 3, W - 6, H - 6);

    c.textAlign = 'left';
    c.font = `600 28px ${FUENTE}`;
    c.fillStyle = '#ffd27a';
    c.fillText(d.enPlaneta ? `CASTILLO  ${d.objetivos}` : `OBJETIVOS  ${d.objetivos}`, 22, 44);
    c.fillStyle = '#ff9a8a';
    c.fillText(`CAZAS  ${d.cazas}`, 320, 44);

    c.font = `500 22px ${FUENTE}`;
    c.fillStyle = CIAN;
    c.fillText(`VEL  ${d.rapidez} m/s`, 22, 84);
    c.textAlign = 'right';
    if (d.enPlaneta) {
      // En la superficie interesa la altura sobre el suelo, no el crucero.
      c.fillStyle = d.altitud < 60 ? '#ff8a6a' : '#8dff8d';
      c.fillText(`ALTURA ${d.altitud} m  ·  NÚCLEO ${d.nucleoExpuesto ? 'EXPUESTO' : 'BLINDADO'}`, 490, 84);
    } else if (d.meta) {
      // Fase 2 en órbita: ya no hay crucero; la orden es bajar al planeta.
      c.fillStyle = '#ffd27a';
      c.fillText('FASE 2: SALTA AL PLANETA', 490, 84);
    } else {
      c.fillStyle = d.escudoCrucero ? '#ff8a6a' : '#8dff8d';
      c.fillText(d.escudoCrucero ? 'ESCUDO CRUCERO: ACTIVO' : 'ESCUDO CRUCERO: CAÍDO', 490, 84);
    }

    // Separador y bloque del blanco actual.
    c.fillStyle = 'rgba(127, 233, 255, 0.35)';
    c.fillRect(22, 104, W - 44, 2);
    c.textAlign = 'left';
    c.font = `500 20px ${FUENTE}`;
    c.fillStyle = 'rgba(127, 233, 255, 0.8)';
    c.fillText('BLANCO', 22, 136);

    if (d.blancoTipo) {
      const hostil = d.blancoTipo === 'caza' || d.blancoTipo === 'torreta';
      c.font = `700 34px ${FUENTE}`;
      c.fillStyle = hostil ? '#ff7a66' : '#7fe9ff';
      c.fillText(NOMBRE[d.blancoTipo], 22, 178);
      c.textAlign = 'right';
      c.fillStyle = '#ffffff';
      c.fillText(`${d.blancoDist} m`, 490, 178);

      // Barra de integridad del blanco (o aviso de blindaje).
      c.textAlign = 'left';
      c.fillStyle = 'rgba(255, 255, 255, 0.14)';
      c.fillRect(22, 200, W - 44, 22);
      if (d.blancoBlindado) {
        c.fillStyle = '#3f8dff';
        c.fillRect(22, 200, W - 44, 22);
        c.font = `700 18px ${FUENTE}`;
        c.fillStyle = '#ffffff';
        c.fillText(d.enPlaneta ? 'BLINDADO — DESTRUYE LAS TORRETAS DEL CASTILLO' : 'BLINDADO — DESTRUYE LOS GENERADORES', 32, 217);
      } else {
        c.fillStyle = hostil ? '#ff7a66' : '#7fe9ff';
        c.fillRect(22, 200, (W - 44) * (d.blancoVida / 100), 22);
      }
    } else {
      c.font = `500 26px ${FUENTE}`;
      c.fillStyle = 'rgba(255, 255, 255, 0.45)';
      c.fillText('— sin contacto —', 22, 180);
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
      new THREE.Float32BufferAttribute([-0.32, -0.3, 0, 0.32, -0.3, 0, 0, 0.42, 0], 3),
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
      this._flecha.position.set(Math.cos(a) * 2.6, Math.sin(a) * 2.6, -40);
      this._flecha.rotation.z = a - Math.PI / 2;
      this._flecha.material.color.setHex(color);
    }
  }

  // --- Avisos breves -------------------------------------------------------

  _crearAviso(nave) {
    this._aviso = crearLienzo(1024, 96);
    this._planoAviso = crearPlano(this._aviso, 3.2, 0.3, { siempreVisible: true });
    this._planoAviso.position.set(0, 0.62, -5);
    this._planoAviso.visible = false;
    nave.add(this._planoAviso);
  }

  /** Muestra una línea de texto durante `segundos`. */
  aviso(texto, segundos = 3, color = '#ffd27a') {
    this._tAviso = segundos;
    this._planoAviso.visible = true;
    if (texto === this._textoAviso) return; // mismo texto: solo renueva el tiempo
    this._textoAviso = texto;
    const { ctx: c, canvas, textura } = this._aviso;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.font = `700 44px ${FUENTE}`;
    // Los textos largos se encogen lo justo para caber en el lienzo.
    const ancho = c.measureText(texto).width;
    if (ancho > canvas.width - 40) {
      c.font = `700 ${Math.floor((44 * (canvas.width - 40)) / ancho)}px ${FUENTE}`;
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 8;
    c.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    c.strokeText(texto, canvas.width / 2, canvas.height / 2);
    c.fillStyle = color;
    c.fillText(texto, canvas.width / 2, canvas.height / 2);
    textura.needsUpdate = true;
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
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(2, 12, 20, 0.82)';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = color;
    c.lineWidth = 6;
    c.strokeRect(8, 8, W - 16, H - 16);

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.font = `800 ${pie.length ? 68 : 84}px ${FUENTE}`;
    c.fillText(titulo, W / 2, pie.length ? 84 : 140);

    c.fillStyle = '#ffffff';
    c.font = `500 ${pie.length ? 34 : 40}px ${FUENTE}`;
    const y0 = pie.length ? 160 : 270;
    const paso = pie.length ? 46 : 62;
    lineas.forEach((linea, i) => c.fillText(linea, W / 2, y0 + i * paso));

    // Pie en letra pequeña, alineado al borde inferior.
    c.fillStyle = 'rgba(190, 235, 255, 0.92)';
    c.font = `500 25px ${FUENTE}`;
    pie.forEach((linea, i) => c.fillText(linea, W / 2, H - 34 - (pie.length - 1 - i) * 34));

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
   *          rapidez:number, escudoCrucero:boolean}} d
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
    const rapidez = Math.round(d.rapidez / 5) * 5;
    const blancoDist = Math.round(b.dist / 20) * 20;
    const blancoVida = Math.ceil(b.vida * 20) * 5;
    const enPlaneta = !!d.enPlaneta;
    const altitud = enPlaneta ? Math.max(0, Math.round(d.altitud / 20) * 20) : 0;
    const clave =
      `${d.objetivos}|${d.cazas}|${rapidez}|${d.escudoCrucero}|` +
      `${b.tipo}|${blancoDist}|${blancoVida}|${b.blindado}|${enPlaneta}|${altitud}|${d.nucleoExpuesto}|${d.meta || 0}`;
    if (clave !== this._claveEstado) {
      this._claveEstado = clave;
      this._dibujarEstado({
        objetivos: d.objetivos,
        cazas: d.cazas,
        rapidez,
        escudoCrucero: d.escudoCrucero,
        enPlaneta,
        altitud,
        nucleoExpuesto: !!d.nucleoExpuesto,
        meta: d.meta || 0,
        blancoTipo: b.tipo,
        blancoDist,
        blancoVida,
        blancoBlindado: b.blindado,
      });
    }

    if (this._tAviso > 0) {
      this._tAviso -= dt;
      if (this._tAviso <= 0) this._planoAviso.visible = false;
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
