// ---------------------------------------------------------------------------
// input.js — Mandos Touch (WebXR), respuesta háptica y teclado de pruebas.
//
// Dos esquemas de control, conmutables desde el menú:
//
//  'palanca'  (por defecto) — el mando ES la palanca de un avión. Se juega con
//             UNA sola mano; la otra es opcional.
//               Inclinar adelante / atrás ....... cabeceo (morro abajo / arriba)
//               Inclinar a izquierda / derecha .. alabeo
//               Girar la muñeca (como un pomo) .. guiñada
//               Stick: arriba / abajo ........... palanca de gases (se queda donde la dejas)
//               Stick: izquierda / derecha ...... timón (guiñada fina)
//               Gatillo ......................... disparo
//               Agarre (mantener) ............... "embrague": suelta la palanca para
//                                                 recolocar la mano; al soltar, la
//                                                 postura actual pasa a ser el centro
//               A / X (mantener) ................ aerofreno (giros cerrados)
//               B / Y (mantener) ................ postcombustión
//               Clic del stick .................. recentrar vista y palanca
//
//  'sticks'   — el esquema clásico: stick derecho cabeceo/alabeo, stick
//             izquierdo guiñada/acelerador, gatillos o agarres para disparar.
//
// Convenio de salida (todo en el rango -1..1):
//   cabeceo    +1 = morro arriba        alabeo     +1 = giro a la derecha
//   guinada    +1 = morro a la derecha  acelerador +1 = máxima potencia
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';

const C = CFG.control;
const ZONA_MUERTA = 0.15;
const CLAVE_MODO = 'combate-vr-modo-control';

const _qAhora = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _euler = new THREE.Euler();

const limitar = (v) => Math.max(-1, Math.min(1, v));

/** Elimina la zona muerta del stick y reescala para que no haya salto. */
function filtrar(v) {
  const a = Math.abs(v);
  if (a < ZONA_MUERTA) return 0;
  return (Math.sign(v) * (a - ZONA_MUERTA)) / (1 - ZONA_MUERTA);
}

/**
 * Convierte un ángulo de inclinación (rad) en mando -1..1: zona muerta,
 * recorrido máximo y una curva que da precisión cerca del centro.
 */
function inclinacion(angulo) {
  const a = Math.abs(angulo);
  if (a < C.zonaMuerta) return 0;
  const f = Math.min(1, (a - C.zonaMuerta) / (C.anguloMax - C.zonaMuerta));
  return Math.sign(angulo) * Math.pow(f, C.curva);
}

export class Entrada {
  /** @param {THREE.WebGLRenderer} renderer */
  constructor(renderer) {
    this.renderer = renderer;

    /** Esquema activo: 'palanca' | 'sticks'. Se recuerda entre sesiones. */
    this.modo = C.modo;
    try {
      const guardado = localStorage.getItem(CLAVE_MODO);
      if (guardado === 'palanca' || guardado === 'sticks') this.modo = guardado;
    } catch {
      // Sin acceso a localStorage (modo privado): se usa el valor por defecto.
    }

    // --- Salidas que lee el resto del juego ---
    this.cabeceo = 0;
    this.alabeo = 0;
    this.guinada = 0;
    this.acelerador = 0;
    this.disparo = false; // gatillo mantenido
    this.disparoPulsado = false; // flanco: true solo el frame en que se pulsa
    this.recentrarPulsado = false; // clic de stick (o tecla R)
    this.cambioModoPulsado = false; // A/X (o tecla M): solo se usa en el menú
    this.embragado = false; // agarre mantenido en modo palanca
    this.salto = false; // tecla H: atajo de escritorio para el hipersalto

    /** Grupo de la cámara (lo asigna main.js): pasa la pose del mando a ejes de la nave. */
    this.rig = null;

    this._gases = 0; // posición de la palanca de gases (-1..1), persistente
    this._previo = { disparo: false, recentrar: false, modo: false, embrague: false };
    this._teclas = new Set();
    this._mandos = { left: null, right: null };

    // Empuñaduras: Three.js actualiza su orientación cada frame con la pose real.
    this._punos = { left: null, right: null };
    this._neutro = { left: new THREE.Quaternion(), right: new THREE.Quaternion() };
    this._calibrado = { left: false, right: false };
    for (let i = 0; i < 2; i++) {
      const puno = renderer.xr.getControllerGrip(i);
      puno.addEventListener('connected', (e) => {
        const mano = e.data && e.data.handedness;
        if (mano === 'left' || mano === 'right') {
          this._punos[mano] = puno;
          this._calibrado[mano] = false; // se calibra en el primer frame con pose
        }
      });
      puno.addEventListener('disconnected', () => {
        for (const mano of ['left', 'right']) if (this._punos[mano] === puno) this._punos[mano] = null;
      });
    }

    window.addEventListener('keydown', (e) => {
      this._teclas.add(e.code);
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this._teclas.delete(e.code));
    window.addEventListener('blur', () => this._teclas.clear());
  }

  // --- Modo de control -----------------------------------------------------

  /** Alterna entre 'palanca' y 'sticks' y lo recuerda. */
  alternarModo() {
    this.modo = this.modo === 'palanca' ? 'sticks' : 'palanca';
    this._gases = 0;
    this.calibrar();
    try {
      localStorage.setItem(CLAVE_MODO, this.modo);
    } catch {
      // Sin almacenamiento: el cambio vale solo para esta sesión.
    }
    return this.modo;
  }

  /** Mano que hace de palanca: la preferida si está conectada; si no, la otra. */
  _manoPalanca() {
    const preferida = C.mano === 'left' ? 'left' : 'right';
    const otra = preferida === 'left' ? 'right' : 'left';
    if (this._mandos[preferida]) return preferida;
    if (this._mandos[otra]) return otra;
    return null;
  }

  /** Orientación actual de la empuñadura en ejes de la nave. */
  _orientacion(mano, destino) {
    const puno = this._punos[mano];
    if (!puno) return false;
    destino.copy(puno.quaternion);
    if (this.rig) destino.premultiply(this.rig.quaternion);
    return true;
  }

  /**
   * Toma la postura actual de la mano como centro de la palanca. Llamar al
   * empezar la misión y siempre que se recentre la vista.
   */
  calibrar() {
    for (const mano of ['left', 'right']) {
      this._calibrado[mano] = this._orientacion(mano, this._neutro[mano]);
    }
    this.pulso('ambos', 0.25, 30); // confirmación táctil
  }

  /** Pone la palanca de gases en crucero (al empezar cada misión). */
  reiniciarGases() {
    this._gases = 0;
  }

  // --- Lectura por frame ---------------------------------------------------

  /**
   * Llamar una vez por frame, antes de actualizar el juego.
   * @param {number} dt segundos desde el frame anterior
   */
  actualizar(dt = 0) {
    let cabeceo = 0;
    let alabeo = 0;
    let guinada = 0;
    let acelerador = 0;
    let disparo = false;
    let recentrar = false;
    let cambioModo = false;
    let embrague = false;

    this._mandos.left = null;
    this._mandos.right = null;

    // Localiza los gamepads de cada mano.
    const sesion = this.renderer.xr.getSession();
    if (sesion) {
      const fuentes = sesion.inputSources;
      for (let i = 0; i < fuentes.length; i++) {
        const f = fuentes[i];
        if (f.gamepad && (f.handedness === 'left' || f.handedness === 'right')) {
          this._mandos[f.handedness] = f.gamepad;
        }
      }
    }

    const palanca = this.modo === 'palanca' ? this._manoPalanca() : null;

    // Embrague: se resuelve ANTES de leer la inclinación, para que al soltarlo
    // la postura en la que queda la mano sea ya el nuevo centro (sin tirón).
    if (palanca) {
      const b = this._mandos[palanca].buttons;
      embrague = !!(b[1] && b[1].pressed);
    }
    if (this._previo.embrague && !embrague) this.calibrar();
    this._previo.embrague = embrague;
    this.embragado = embrague;

    for (const mano of ['left', 'right']) {
      const gp = this._mandos[mano];
      if (!gp) continue;

      // Perfil "xr-standard": el thumbstick está en los ejes 2 y 3.
      const ejes = gp.axes;
      const x = filtrar(ejes.length >= 4 ? ejes[2] : ejes[0] || 0);
      const y = filtrar(ejes.length >= 4 ? ejes[3] : ejes[1] || 0);
      const b = gp.buttons;
      const pulsado = (n) => !!(b[n] && b[n].pressed);

      // 0 = gatillo, 1 = agarre, 3 = clic del stick, 4 = A/X, 5 = B/Y
      if (pulsado(0)) disparo = true;
      if (pulsado(3)) recentrar = true;
      if (pulsado(4)) cambioModo = true;

      if (this.modo === 'sticks') {
        if (pulsado(1)) disparo = true;
        if (mano === 'right') {
          alabeo += x;
          cabeceo += y; // empujar el stick (y = -1) baja el morro
        } else {
          guinada += x;
          acelerador += -y; // empujar el stick acelera
        }
        continue;
      }

      // --- Modo palanca ---
      // El stick de cualquiera de las dos manos mueve gases y timón.
      this._gases = limitar(this._gases - y * C.rapidezGases * dt);
      guinada += x * C.timonStick;
      if (pulsado(4)) acelerador -= 2; // aerofreno: manda sobre la palanca de gases
      if (pulsado(5)) acelerador += 2; // postcombustión

      if (mano !== palanca || embrague) continue; // con el embrague, la palanca está suelta

      if (!this._orientacion(mano, _qAhora)) continue;
      if (!this._calibrado[mano]) {
        this._neutro[mano].copy(_qAhora);
        this._calibrado[mano] = true;
      }
      // Giro que lleva de la postura neutra a la actual, en ejes de la nave.
      _qDelta.copy(this._neutro[mano]).invert().premultiply(_qAhora);
      _euler.setFromQuaternion(_qDelta, 'YXZ');
      // Regla de la mano derecha: inclinar hacia delante es un giro NEGATIVO
      // en X, y eso debe bajar el morro (cabeceo negativo): mismo signo.
      cabeceo += inclinacion(_euler.x);
      alabeo += inclinacion(-_euler.z);
      if (C.guinadaPorGiro) guinada += inclinacion(-_euler.y);
    }

    if (this.modo === 'palanca') acelerador += this._gases;

    // --- Teclado (escritorio) ---------------------------------------------
    const t = this._teclas;
    // Cursores: cabeceo (↑ baja el morro, como empujar la palanca) y guiñada.
    // W / S: acelerador y freno.
    if (t.has('ArrowDown')) cabeceo += 1;
    if (t.has('ArrowUp')) cabeceo -= 1;
    if (t.has('KeyD')) alabeo += 1;
    if (t.has('KeyA')) alabeo -= 1;
    if (t.has('KeyE') || t.has('ArrowRight')) guinada += 1;
    if (t.has('KeyQ') || t.has('ArrowLeft')) guinada -= 1;
    if (t.has('KeyW')) acelerador += 1;
    if (t.has('KeyS')) acelerador -= 1;
    if (t.has('Space') || t.has('Enter')) disparo = true;
    if (t.has('KeyR')) recentrar = true;
    if (t.has('KeyM')) cambioModo = true;
    this.salto = t.has('KeyH');

    this.cabeceo = limitar(cabeceo);
    this.alabeo = limitar(alabeo);
    this.guinada = limitar(guinada);
    this.acelerador = limitar(acelerador);

    const p = this._previo;
    this.disparo = disparo;
    this.disparoPulsado = disparo && !p.disparo;
    p.disparo = disparo;
    this.recentrarPulsado = recentrar && !p.recentrar;
    p.recentrar = recentrar;
    this.cambioModoPulsado = cambioModo && !p.modo;
    p.modo = cambioModo;
  }

  // --- Hápticos ------------------------------------------------------------

  /**
   * Vibración háptica.
   * @param {'left'|'right'|'ambos'} mano
   * @param {number} intensidad 0..1
   * @param {number} ms duración en milisegundos
   */
  pulso(mano, intensidad, ms) {
    if (mano === 'ambos' || mano === 'left') this._vibrar(this._mandos.left, intensidad, ms);
    if (mano === 'ambos' || mano === 'right') this._vibrar(this._mandos.right, intensidad, ms);
  }

  _vibrar(gp, intensidad, ms) {
    if (!gp) return;
    try {
      const actuador = gp.hapticActuators && gp.hapticActuators[0];
      if (actuador && actuador.pulse) {
        actuador.pulse(intensidad, ms);
      } else if (gp.vibrationActuator && gp.vibrationActuator.playEffect) {
        gp.vibrationActuator.playEffect('dual-rumble', {
          duration: ms,
          strongMagnitude: intensidad,
          weakMagnitude: intensidad,
        });
      }
    } catch {
      // Algunos navegadores lanzan si el mando se desconecta a mitad: se ignora.
    }
  }
}
