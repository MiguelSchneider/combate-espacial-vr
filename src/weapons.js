// ---------------------------------------------------------------------------
// weapons.js — Láseres de todos los bandos en un único pool instanciado.
//
// - 1 InstancedMesh para TODOS los proyectiles (1 draw call), con color y
//   escala por instancia: azul = jugador, verde = cazas, rojo = torretas.
// - Sin creación de objetos al disparar: el estado vive en arrays planos.
// - Colisión por segmento (posición anterior -> actual) contra esferas, para
//   que un láser rápido no atraviese un objetivo entre dos frames.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';

const MAX = CFG.laser.max;

export const BANDO_JUGADOR = 0;
export const BANDO_ENEMIGO = 1;

// Tipos de proyectil: color (lineal, >1 no hace falta con mezcla aditiva) y escala.
// `halo` es el diámetro (m) del resplandor que acompaña a cada proyectil.
const TIPOS = {
  jugador: { color: [0.35, 0.8, 1.0], ancho: 1, largo: 1, halo: 2.4 },
  caza: { color: [0.25, 1.0, 0.3], ancho: 1.3, largo: 0.8, halo: 3 },
  torreta: { color: [1.0, 0.16, 0.1], ancho: 5, largo: 1.6, halo: 11 },
};

const EJE_Z = new THREE.Vector3(0, 0, 1);
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _f = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _boca = new THREE.Vector3();
const _mira = new THREE.Vector3();
const _dir = new THREE.Vector3();

/** ¿El segmento p0->p1 pasa a menos de `radio` del punto `c`? */
function segmentoTocaEsfera(p0, p1, c, radio) {
  _d.subVectors(p1, p0);
  _f.subVectors(c, p0);
  const largo2 = _d.lengthSq();
  let t = largo2 > 0 ? _f.dot(_d) / largo2 : 0;
  t = Math.max(0, Math.min(1, t));
  _d.multiplyScalar(t).sub(_f); // vector del centro al punto más cercano
  return _d.lengthSq() <= radio * radio;
}

export class Armas {
  /**
   * @param {THREE.Scene} escena
   * @param {import('./effects.js').Efectos} efectos
   * @param {import('./audio.js').Sonido} sonido
   */
  constructor(escena, efectos, sonido) {
    this.efectos = efectos;
    this.sonido = sonido;

    // Estado por proyectil.
    this._vivo = new Uint8Array(MAX);
    this._bando = new Uint8Array(MAX);
    this._pos = new Float32Array(MAX * 3);
    this._vel = new Float32Array(MAX * 3);
    this._quat = new Float32Array(MAX * 4);
    this._col = new Float32Array(MAX * 3);
    this._ancho = new Float32Array(MAX);
    this._largo = new Float32Array(MAX);
    this._halo = new Float32Array(MAX);
    this._vida = new Float32Array(MAX);
    this._dano = new Float32Array(MAX);
    this._cursor = 0;

    // Un prisma alargado sobre el eje Z, brillante y sin iluminación.
    this.malla = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.16, 0.16, 7),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false, // los láseres deben verse saturados, no "revelados"
      }),
      MAX,
    );
    this.malla.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.malla.setColorAt(0, new THREE.Color(1, 1, 1)); // fuerza la creación de instanceColor
    this.malla.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.malla.frustumCulled = false;
    this.malla.count = 0;
    escena.add(this.malla);

    // Cañones del jugador.
    this._enfriamiento = 0;
    this._parExterior = false;

    /** Callback opcional al disparar el jugador (para hápticos): () => void */
    this.alDisparar = null;
    /** Callback opcional cuando un láser del jugador daña a un enemigo: () => void */
    this.alAcertar = null;
  }

  reiniciar() {
    this._vivo.fill(0);
    this.malla.count = 0;
    this._enfriamiento = 0;
  }

  /**
   * Lanza un proyectil.
   * @param {THREE.Vector3} origen
   * @param {THREE.Vector3} direccion unitaria
   * @param {number} rapidez
   * @param {number} dano
   * @param {number} bando BANDO_JUGADOR | BANDO_ENEMIGO
   * @param {'jugador'|'caza'|'torreta'} tipo
   * @param {number} [vida]
   */
  disparar(origen, direccion, rapidez, dano, bando, tipo, vida = CFG.laser.vida) {
    // Busca un hueco libre empezando por el cursor.
    let i = -1;
    for (let n = 0; n < MAX; n++) {
      const c = (this._cursor + n) % MAX;
      if (!this._vivo[c]) {
        i = c;
        break;
      }
    }
    if (i < 0) return; // pool agotado: se pierde el disparo, nunca se reserva memoria
    this._cursor = (i + 1) % MAX;

    const t = TIPOS[tipo];
    const j = i * 3;
    this._vivo[i] = 1;
    this._bando[i] = bando;
    this._pos[j] = origen.x;
    this._pos[j + 1] = origen.y;
    this._pos[j + 2] = origen.z;
    this._vel[j] = direccion.x * rapidez;
    this._vel[j + 1] = direccion.y * rapidez;
    this._vel[j + 2] = direccion.z * rapidez;
    _q.setFromUnitVectors(EJE_Z, direccion);
    _q.toArray(this._quat, i * 4);
    this._col[j] = t.color[0];
    this._col[j + 1] = t.color[1];
    this._col[j + 2] = t.color[2];
    this._ancho[i] = t.ancho;
    this._largo[i] = t.largo;
    this._halo[i] = t.halo;
    this._vida[i] = vida;
    this._dano[i] = dano;
  }

  /**
   * Cañones cuádruples del jugador: disparan por pares alternos (interior /
   * exterior) y convergen en el punto de mira frontal.
   */
  actualizarCanones(dt, jugador, apretando) {
    this._enfriamiento -= dt;
    if (!apretando || this._enfriamiento > 0) return;
    this._enfriamiento = CFG.laser.cadencia;

    _mira.copy(jugador.pos).addScaledVector(jugador.adelante, CFG.laser.convergencia);
    const base = this._parExterior ? 2 : 0;
    for (let n = 0; n < 2; n++) {
      jugador.bocaMundo(base + n, _boca);
      _dir.subVectors(_mira, _boca).normalize();
      this.disparar(
        _boca, _dir,
        CFG.laser.rapidezJugador, CFG.laser.danoJugador,
        BANDO_JUGADOR, 'jugador',
      );
      this.efectos.resplandor(_boca, 1.6, 0.5, 0.85, 1.0); // fogonazo en la boca del cañón
    }
    this._parExterior = !this._parExterior;

    this.sonido.reproducir('laser');
    if (this.alDisparar) this.alDisparar();
  }

  /**
   * Avanza todos los proyectiles, resuelve colisiones y actualiza las instancias.
   * @param {number} dt
   * @param {import('./player.js').Jugador} jugador
   * @param {import('./enemies.js').Enemigos} enemigos
   */
  actualizar(dt, jugador, enemigos) {
    const matrices = this.malla.instanceMatrix.array;
    const colores = this.malla.instanceColor.array;
    let k = 0;

    for (let i = 0; i < MAX; i++) {
      if (!this._vivo[i]) continue;

      this._vida[i] -= dt;
      if (this._vida[i] <= 0) {
        this._vivo[i] = 0;
        continue;
      }

      const j = i * 3;
      _p0.set(this._pos[j], this._pos[j + 1], this._pos[j + 2]);
      _p1.set(
        _p0.x + this._vel[j] * dt,
        _p0.y + this._vel[j + 1] * dt,
        _p0.z + this._vel[j + 2] * dt,
      );

      // Los disparos enemigos también mueren contra el terreno del planeta
      // (los del jugador lo hacen dentro de _impactoEnEnemigos).
      const impacto =
        this._bando[i] === BANDO_JUGADOR
          ? this._impactoEnEnemigos(_p0, _p1, this._dano[i], enemigos)
          : this._impactoEnJugador(_p0, _p1, this._dano[i], jugador) ||
            (enemigos.superficie !== null && enemigos.superficie.impacto(_p1));

      if (impacto) {
        this._vivo[i] = 0;
        continue;
      }

      this._pos[j] = _p1.x;
      this._pos[j + 1] = _p1.y;
      this._pos[j + 2] = _p1.z;

      // Escribe la instancia compactada en la posición k.
      _q.fromArray(this._quat, i * 4);
      _s.set(this._ancho[i], this._ancho[i], this._largo[i]);
      _m.compose(_p1, _q, _s);
      _m.toArray(matrices, k * 16);
      const o = k * 3;
      colores[o] = this._col[j];
      colores[o + 1] = this._col[j + 1];
      colores[o + 2] = this._col[j + 2];
      k++;

      // Halo: da volumen al láser incluso visto de frente o de cola.
      this.efectos.resplandor(_p1, this._halo[i], this._col[j] * 0.7, this._col[j + 1] * 0.7, this._col[j + 2] * 0.7);
    }

    this.malla.count = k;
    if (k > 0) {
      this.malla.instanceMatrix.needsUpdate = true;
      this.malla.instanceColor.needsUpdate = true;
    }
  }

  _impactoEnJugador(p0, p1, dano, jugador) {
    if (!jugador.vivo) return false;
    if (!segmentoTocaEsfera(p0, p1, jugador.pos, CFG.jugador.radio)) return false;
    jugador.recibirImpacto(dano);
    return true;
  }

  _impactoEnEnemigos(p0, p1, dano, enemigos) {
    // 1) Cazas.
    const cazas = enemigos.cazas;
    for (let c = 0; c < cazas.length; c++) {
      const caza = cazas[c];
      if (!caza.vivo) continue;
      if (segmentoTocaEsfera(p0, p1, caza.pos, CFG.caza.radio)) {
        this.efectos.chispas(p1, 0xffb060, 5);
        enemigos.danarCaza(caza, dano);
        if (this.alAcertar) this.alAcertar();
        return true;
      }
    }

    // 2) Módulos destructibles del crucero.
    const modulos = enemigos.modulos;
    for (let n = 0; n < modulos.length; n++) {
      const mod = modulos[n];
      if (!mod.vivo) continue;
      if (segmentoTocaEsfera(p0, p1, mod.pos, mod.radio)) {
        const blindado = !enemigos.danarModulo(mod, dano, p1);
        // Azul = la barrera lo ha absorbido; naranja = daño real.
        this.efectos.chispas(p1, blindado ? 0x55aaff : 0xffb060, 6);
        this.sonido.reproducir(blindado ? 'escudo' : 'chispa', p1);
        if (!blindado && this.alAcertar) this.alAcertar();
        return true;
      }
    }

    // 3) Casco indestructible del crucero: absorbe el disparo.
    if (enemigos.puntoEnCasco(p1, p0)) {
      this.efectos.chispas(p0, 0xff8844, 4);
      this.sonido.reproducir('chispa', p0);
      return true;
    }
    return false;
  }
}
