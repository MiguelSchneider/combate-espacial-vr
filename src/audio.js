// ---------------------------------------------------------------------------
// audio.js — Audio espacial procedural: todo se sintetiza con Web Audio API
// (osciladores + ruido filtrado) y se ubica en 3D con THREE.PositionalAudio.
//
// Arquitectura:
//   AudioListener (en la cámara XR: sigue a la cabeza del jugador)
//   ├── Sonidos PROPIOS, sin posición: láser, impactos, alertas, motor.
//   ├── VOCES: pool de PositionalAudio para efectos puntuales (explosiones,
//   │   disparos enemigos, chispas). Cada disparo toma la voz que antes queda
//   │   libre, la coloca en el punto del mundo y sintetiza dentro de ella.
//   ├── MOTORES DE CAZA: unos pocos emisores continuos que se asignan cada
//   │   frame a los cazas más cercanos, con efecto Doppler: se les oye venir,
//   │   pasar y alejarse, y se sabe por dónde sin mirar el radar.
//   └── ZUMBIDO DEL CRUCERO: emisor grave fijo en la nave capital.
//
// Los grafos de síntesis se conectan a un PositionalAudio mediante
// `setNodeSource()`, que acepta cualquier AudioNode como fuente.
// Nada suena hasta que `iniciar()` se llama desde un gesto del usuario.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';

const A = CFG.audio;

// Separación mínima (s) entre dos sonidos iguales, para no saturar la mezcla.
const SEPARACION = {
  laser: 0.05,
  laserEnemigo: 0.06,
  torreta: 0.08,
  chispa: 0.08,
  escudo: 0.1,
  explosion: 0.04,
  escudoCae: 1,
  impacto: 0.08,
  alerta: 0.5,
};

// Más allá de esta distancia un efecto puntual ni se sintetiza.
const DIST_MAX = 2600;
// "Velocidad del sonido" ficticia para el Doppler (menor = efecto más marcado).
const V_SONIDO = 420;

const _v = new THREE.Vector3();
const _vel = new THREE.Vector3();

export class Sonido {
  /**
   * @param {THREE.Camera} camara donde se monta el oyente
   * @param {THREE.Scene} escena donde viven los emisores posicionales
   */
  constructor(camara, escena) {
    this.camara = camara;
    this.escena = escena;

    this.ctx = null;
    this.oyente = null;
    this.salida = null; // entrada del oyente: destino de los sonidos sin posición
    this._ruido = null;
    this._ultimo = {};
    this._motor = null;
    this._voces = [];
    this._motoresCaza = [];
    this._crucero = null;
    this._posOyente = new THREE.Vector3();
    this._cazaUsado = new Uint8Array(CFG.caza.max);
  }

  /** Debe llamarse desde un gesto del usuario (clic, tecla o inicio de sesión VR). */
  iniciar() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    if (!(window.AudioContext || window.webkitAudioContext)) return;

    // El AudioListener crea (o reutiliza) el AudioContext compartido de Three.js.
    this.oyente = new THREE.AudioListener();
    this.oyente.setMasterVolume(A.volumen);
    this.camara.add(this.oyente);
    this.ctx = this.oyente.context;
    this.salida = this.oyente.getInput();
    if (this.ctx.state === 'suspended') this.ctx.resume();

    // Un segundo de ruido blanco reutilizable para explosiones e impactos.
    const n = this.ctx.sampleRate;
    this._ruido = this.ctx.createBuffer(1, n, n);
    const datos = this._ruido.getChannelData(0);
    for (let i = 0; i < n; i++) datos[i] = Math.random() * 2 - 1;

    this._crearMotor();
    this._crearVoces();
    this._crearMotoresCaza();
    this._crearZumbidoCrucero();
  }

  // === Emisores posicionales ===============================================

  /** PositionalAudio alimentado por un nodo de ganancia propio (su "bus"). */
  _crearEmisor(refDist, atenuacion) {
    const audio = new THREE.PositionalAudio(this.oyente);
    audio.setDistanceModel('inverse');
    audio.setRefDistance(refDist);
    audio.setRolloffFactor(atenuacion);
    // HRTF da elevación y delante/detrás reales con auriculares, a costa de CPU.
    audio.panner.panningModel = A.hrtf ? 'HRTF' : 'equalpower';
    const bus = this.ctx.createGain();
    audio.setNodeSource(bus);
    this.escena.add(audio);
    return { audio, bus };
  }

  _crearVoces() {
    for (let i = 0; i < A.voces; i++) {
      const voz = this._crearEmisor(40, 1);
      voz.libreEn = 0;
      this._voces.push(voz);
    }
  }

  /**
   * Reserva la voz que antes queda libre y la sitúa en `pos`.
   * @returns {AudioNode} nodo al que conectar la síntesis
   */
  _voz(pos, refDist, duracion) {
    let voz = this._voces[0];
    for (let i = 1; i < this._voces.length; i++) {
      if (this._voces[i].libreEn < voz.libreEn) voz = this._voces[i];
    }
    voz.libreEn = this.ctx.currentTime + duracion;
    voz.audio.position.copy(pos);
    voz.audio.setRefDistance(refDist);
    voz.audio.updateMatrixWorld(true); // mueve el panner ya, sin esperar al render
    return voz.bus;
  }

  /** Emisores continuos de motor que se reparten entre los cazas cercanos. */
  _crearMotoresCaza() {
    const ctx = this.ctx;
    for (let i = 0; i < A.motoresCaza; i++) {
      const emisor = this._crearEmisor(28, 1.3);
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'square';
      const filtro = ctx.createBiquadFilter();
      filtro.type = 'bandpass';
      filtro.frequency.value = 520;
      filtro.Q.value = 0.9;
      const gan = ctx.createGain();
      gan.gain.value = 0;
      osc1.connect(filtro);
      osc2.connect(filtro);
      filtro.connect(gan).connect(emisor.bus);
      osc1.start();
      osc2.start();
      // Cada emisor tiene un tono base algo distinto: se distinguen entre sí.
      emisor.base = 128 + i * 11;
      emisor.osc1 = osc1;
      emisor.osc2 = osc2;
      emisor.gan = gan;
      this._motoresCaza.push(emisor);
    }
  }

  _crearZumbidoCrucero() {
    const ctx = this.ctx;
    const emisor = this._crearEmisor(220, 1);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.value = 37;
    osc2.frequency.value = 55.6; // ligeramente desafinado: batido lento
    const filtro = ctx.createBiquadFilter();
    filtro.type = 'lowpass';
    filtro.frequency.value = 170;
    const gan = ctx.createGain();
    gan.gain.value = 0;
    osc1.connect(filtro);
    osc2.connect(filtro);
    filtro.connect(gan).connect(emisor.bus);
    osc1.start();
    osc2.start();
    emisor.gan = gan;
    emisor.audio.position.set(0, 0, 0); // el crucero está en el origen
    this._crucero = emisor;
  }

  /**
   * Actualiza los emisores continuos. Llamar cada frame.
   * @param {import('./player.js').Jugador} jugador
   * @param {import('./enemies.js').Enemigos} enemigos
   * @param {boolean} enCombate false en el menú: los enemigos callan
   */
  actualizar(jugador, enemigos, enCombate) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._posOyente.copy(jugador.pos);

    // Crucero: suena mientras siga entero.
    const volCrucero = enCombate && !enemigos.destruido && !enemigos.superficie ? 0.9 : 0;
    this._crucero.gan.gain.setTargetAtTime(volCrucero, t, 0.4);

    // Reparte los emisores entre los cazas vivos más cercanos.
    const cazas = enemigos.cazas;
    this._cazaUsado.fill(0);
    for (let e = 0; e < this._motoresCaza.length; e++) {
      const emisor = this._motoresCaza[e];
      let elegido = -1;
      let menor = Infinity;
      if (enCombate) {
        for (let i = 0; i < cazas.length; i++) {
          if (!cazas[i].vivo || this._cazaUsado[i]) continue;
          const d = cazas[i].pos.distanceToSquared(jugador.pos);
          if (d < menor) {
            menor = d;
            elegido = i;
          }
        }
      }
      if (elegido < 0) {
        emisor.gan.gain.setTargetAtTime(0, t, 0.1);
        continue;
      }
      this._cazaUsado[elegido] = 1;
      const caza = cazas[elegido];
      emisor.audio.position.copy(caza.pos);

      // Doppler: velocidad de acercamiento a lo largo de la línea caza -> jugador.
      _vel.set(0, 0, 1).applyQuaternion(caza.quat).multiplyScalar(caza.rapidez);
      _vel.sub(jugador.velocidad);
      _v.subVectors(jugador.pos, caza.pos).normalize();
      const factor = Math.max(0.6, Math.min(1.7, 1 + _vel.dot(_v) / V_SONIDO));
      emisor.osc1.frequency.setTargetAtTime(emisor.base * factor, t, 0.05);
      emisor.osc2.frequency.setTargetAtTime(emisor.base * 1.503 * factor, t, 0.05);
      emisor.gan.gain.setTargetAtTime(0.55, t, 0.1);
    }
  }

  // === Efectos puntuales ===================================================

  /**
   * Reproduce un efecto. Con `pos` suena en ese punto del mundo; sin `pos`,
   * suena "dentro de la cabina" (sin espacializar).
   * @param {string} nombre laser | laserEnemigo | torreta | explosion | impacto |
   *                        chispa | escudo | escudoCae | alerta | victoria | derrota |
   *                        cargaSalto | salto
   * @param {THREE.Vector3} [pos] posición en el mundo
   * @param {number} [nivel] tamaño de la explosión (0..3)
   */
  reproducir(nombre, pos, nivel = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const minimo = SEPARACION[nombre];
    if (minimo !== undefined) {
      if (t - (this._ultimo[nombre] || -1) < minimo) return;
      this._ultimo[nombre] = t;
    }
    if (pos && pos.distanceToSquared(this._posOyente) > DIST_MAX * DIST_MAX) return;

    switch (nombre) {
      // --- Propios (sin posición) ---
      case 'laser':
        this._barrido(this.salida, 'sawtooth', 1150, 260, 0.13, 0.1, t);
        break;
      case 'impacto':
        this._rafagaRuido(this.salida, 0.22, 1800, 300, 0.5, t, 'lowpass');
        this._barrido(this.salida, 'sine', 150, 45, 0.3, 0.5, t);
        break;
      case 'alerta':
        this._barrido(this.salida, 'square', 880, 880, 0.12, 0.08, t);
        this._barrido(this.salida, 'square', 660, 660, 0.12, 0.08, t + 0.16);
        break;
      case 'victoria':
        [523, 659, 784, 1047].forEach((f, i) =>
          this._barrido(this.salida, 'triangle', f, f, 0.35, 0.14, t + i * 0.16),
        );
        break;
      case 'derrota':
        [392, 330, 262, 196].forEach((f, i) =>
          this._barrido(this.salida, 'sawtooth', f, f * 0.9, 0.4, 0.1, t + i * 0.22),
        );
        break;

      case 'cargaSalto':
        // Los condensadores del hiperimpulsor se cargan: silbido ascendente.
        this._barrido(this.salida, 'sawtooth', 70, 1500, 2.1, 0.13, t);
        this._barrido(this.salida, 'sine', 180, 3200, 2.1, 0.08, t);
        this._rafagaRuido(this.salida, 2.3, 300, 7000, 0.12, t, 'bandpass');
        break;
      case 'salto':
        // Estampido al entrar y al salir del salto.
        this._rafagaRuido(this.salida, 1.3, 2600, 50, 0.9, t, 'lowpass');
        this._barrido(this.salida, 'sine', 130, 24, 1.1, 0.9, t);
        break;

      // --- Espacializados ---
      case 'laserEnemigo':
        this._barrido(this._destino(pos, 35, 0.2), 'square', 620, 160, 0.18, 0.5, t);
        break;
      case 'torreta':
        this._barrido(this._destino(pos, 70, 0.4), 'sawtooth', 320, 70, 0.35, 0.8, t);
        break;
      case 'escudo':
        this._barrido(this._destino(pos, 30, 0.1), 'sine', 1900, 1200, 0.09, 0.35, t);
        break;
      case 'chispa':
        this._rafagaRuido(this._destino(pos, 30, 0.1), 0.07, 3000, 1500, 0.5, t, 'highpass');
        break;
      case 'escudoCae': {
        // La barrera se descarga: zumbido que cae en picado + chisporroteo.
        const destino = this._destino(pos, 260, 1.4);
        this._barrido(destino, 'sawtooth', 1400, 40, 1.3, 0.9, t);
        this._barrido(destino, 'square', 700, 25, 1.1, 0.5, t + 0.05);
        this._rafagaRuido(destino, 0.9, 6000, 400, 0.6, t, 'bandpass');
        break;
      }
      case 'explosion': {
        const dur = 0.5 + nivel * 0.45;
        const destino = this._destino(pos, 70 + nivel * 60, dur);
        this._rafagaRuido(destino, dur, 1400 + nivel * 300, 60, 0.7 + nivel * 0.2, t, 'lowpass');
        this._barrido(destino, 'sine', 95, 28, dur * 0.8, 0.8, t);
        break;
      }
      default:
        break;
    }
  }

  /** Voz posicional si hay posición; si no, la salida directa. */
  _destino(pos, refDist, duracion) {
    return pos ? this._voz(pos, refDist, duracion) : this.salida;
  }

  // === Motor propio ========================================================

  /** Ajusta el zumbido del motor según la fracción de potencia (0..1). */
  ajustarMotor(fraccion) {
    if (!this._motor) return;
    const t = this.ctx.currentTime;
    const m = this._motor;
    m.osc1.frequency.setTargetAtTime(42 + 48 * fraccion, t, 0.15);
    m.osc2.frequency.setTargetAtTime(63 + 75 * fraccion, t, 0.15);
    m.filtro.frequency.setTargetAtTime(170 + 520 * fraccion, t, 0.15);
    m.gan.gain.setTargetAtTime(0.035 + 0.05 * fraccion, t, 0.15);
  }

  /** Silencia o reactiva el motor (por ejemplo, al ser destruido). */
  motorActivo(activo) {
    if (!this._motor) return;
    this._motor.maestro.gain.setTargetAtTime(activo ? 1 : 0, this.ctx.currentTime, 0.2);
  }

  /** Motor: dos osciladores graves desafinados pasados por un filtro paso bajo. */
  _crearMotor() {
    const ctx = this.ctx;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.value = 60;
    osc2.frequency.value = 90;
    const filtro = ctx.createBiquadFilter();
    filtro.type = 'lowpass';
    filtro.frequency.value = 300;
    const gan = ctx.createGain();
    gan.gain.value = 0.05;
    const maestro = ctx.createGain();
    maestro.gain.value = 1;
    osc1.connect(filtro);
    osc2.connect(filtro);
    filtro.connect(gan).connect(maestro).connect(this.salida);
    osc1.start();
    osc2.start();
    this._motor = { osc1, osc2, filtro, gan, maestro };
  }

  // === Bloques de síntesis =================================================

  /** Oscilador con barrido exponencial de frecuencia y envolvente decreciente. */
  _barrido(destino, tipo, f0, f1, dur, vol, t) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gan = ctx.createGain();
    osc.type = tipo;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    gan.gain.setValueAtTime(0.0001, t);
    gan.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t + 0.008);
    gan.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gan).connect(destino);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** Ráfaga de ruido filtrado con barrido del filtro (explosiones, golpes). */
  _rafagaRuido(destino, dur, f0, f1, vol, t, tipoFiltro) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._ruido;
    src.loop = true;
    const filtro = ctx.createBiquadFilter();
    filtro.type = tipoFiltro;
    filtro.frequency.setValueAtTime(f0, t);
    filtro.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    const gan = ctx.createGain();
    gan.gain.setValueAtTime(Math.max(vol, 0.0002), t);
    gan.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filtro).connect(gan).connect(destino);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }
}
