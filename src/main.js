// ---------------------------------------------------------------------------
// main.js — Punto de entrada: renderer WebXR, escena, máquina de estados y
// bucle principal. Aquí solo se CONECTAN los módulos; la lógica vive en ellos.
//
// Estados:  MENU -> JUGANDO -> VICTORIA | DERROTA -> (gatillo) -> JUGANDO
//           JUGANDO <-> SALTO (hipersalto entre la órbita y la superficie del planeta)
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';

import { CFG } from './config.js';
import { Entrada } from './input.js';
import { Sonido } from './audio.js';
import { Efectos, POS_PLANETA } from './effects.js';
import { Jugador } from './player.js';
import { Armas } from './weapons.js';
import { Enemigos } from './enemies.js';
import { Hud } from './hud.js';
import { Planeta } from './planeta.js';
import { Hipersalto } from './salto.js';

// === Diagnóstico en pantalla ================================================
// En el visor no hay consola a mano: cualquier error de carga, de WebGL o al
// pedir la sesión VR se escribe en un recuadro rojo sobre la página 2D.
function avisarError(texto) {
  let caja = document.getElementById('errores');
  if (!caja) {
    caja = document.createElement('pre');
    caja.id = 'errores';
    caja.style.cssText =
      'position:fixed;left:12px;right:12px;bottom:70px;margin:0;padding:10px 14px;z-index:1000;' +
      'font:14px/1.4 ui-monospace,monospace;color:#fff;background:rgba(150,20,10,0.92);' +
      'border-radius:6px;white-space:pre-wrap;max-height:45%;overflow:auto';
    document.body.appendChild(caja);
  }
  caja.textContent += `${texto}\n`;
}
window.addEventListener('error', (e) => {
  const sitio = e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : '';
  avisarError(`ERROR: ${e.message}${sitio}`);
});
window.addEventListener('unhandledrejection', (e) => {
  avisarError(`ERROR (promesa): ${(e.reason && (e.reason.message || e.reason.name)) || e.reason}`);
});

// === Renderer ===============================================================

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
// Mapeo de tonos cinematográfico: comprime las altas luces (sol, explosiones)
// en vez de quemarlas, y es lo que más acerca la imagen a una fotografía.
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = CFG.graficos.exposicion;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1); // foveated rendering al máximo: gran ahorro de GPU en Quest
document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));
renderer.domElement.addEventListener('webglcontextlost', () => {
  avisarError('WebGL: el navegador ha perdido el contexto gráfico (memoria o fallo de la GPU). Recarga la página.');
});
// Un shader que no compila en la GPU del visor no lanza excepción: se avisa aquí.
renderer.debug.onShaderError = (gl, programa, vertice, fragmento) => {
  const registro = gl.getShaderInfoLog(fragmento) || gl.getShaderInfoLog(vertice) || gl.getProgramInfoLog(programa);
  avisarError(`SHADER: ${String(registro).slice(0, 400)}`);
};

const escena = new THREE.Scene();

// near pequeño para la cabina, far grande para el fondo (los anillos llegan a ~10 km).
const camara = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 13000);

// === Módulos ================================================================

const entrada = new Entrada(renderer);
const efectos = new Efectos(escena, renderer); // crea cielo, luces y mapa de reflejos
const jugador = new Jugador(escena, camara);
const sonido = new Sonido(camara, escena); // el oyente va en la cámara: sigue a la cabeza
const armas = new Armas(escena, efectos, sonido);
const enemigos = new Enemigos(escena, armas, efectos);
const hud = new Hud(jugador.nave);
const planeta = new Planeta(escena, armas, efectos); // superficie: oculta hasta el primer salto
hud.crearMinimapa(jugador.nave, planeta.mapa);
const hipersalto = new Hipersalto(jugador.nave);
entrada.rig = jugador.rigCamara; // para leer la inclinación del mando en ejes de la nave

/** Recoloca la vista en la cabina y toma la postura actual de la mano como centro de la palanca. */
function recentrar() {
  jugador.recentrar(renderer);
  entrada.calibrar();
}

// Representación mínima de los mandos dentro de la cabina (presencia de las manos).
{
  const geo = new THREE.BoxGeometry(0.04, 0.05, 0.13);
  const mat = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.6, metalness: 0.3 });
  for (let i = 0; i < 2; i++) {
    const mando = renderer.xr.getController(i);
    mando.add(new THREE.Mesh(geo, mat));
    jugador.rigCamara.add(mando);
  }
}

// === Máquina de estados =====================================================

const MENU = 'menu';
const JUGANDO = 'jugando';
const VICTORIA = 'victoria';
const DERROTA = 'derrota';
const SALTO = 'salto';

let estado = MENU;
let tEstado = 0; // segundos en el estado actual
let recentrarEn = 0; // frames que faltan para recentrar (la pose XR tarda un frame en llegar)

// --- Fases de la misión ---
// Fase 1: destruir el destructor. Fase 2: bajar al planeta y asaltar el
// castillo: primero sus torretas (alimentan el escudo) y después el núcleo.
// Solo entonces hay victoria.
let fase = 1;
let tCartel = 0; // segundos que le quedan en pantalla al cartel de cambio de fase
let tRecordatorio = 0;

// --- Hipersalto ---
let enPlaneta = false; // escenario actual: órbita o superficie
let cargaSalto = 0; // segundos con el gatillo mantenido apuntando al destino
const salto = { aPlaneta: false, cambiado: false, tCambio: 0 };
const DIR_PLANETA = POS_PLANETA.clone().normalize(); // el planeta está "en el infinito": solo importa la dirección
const COS_SALTO = Math.cos(CFG.salto.cono);
const COS_MIRA = Math.cos(0.3);
const T_CARGA = 1.9; // las estelas se estiran
const T_BLANCO = 0.4; // fundido a blanco
const T_SALIDA = 1.0; // vuelta de la imagen al llegar
const CIAN = '#7fe9ff';
const _v = new THREE.Vector3();

// Resumen de controles de cada esquema, para el panel del menú.
const AYUDA_CONTROL = {
  palanca: [
    'CONTROL: PALANCA  ·  el mando es la palanca del avión',
    'Inclinar: cabeceo y alabeo  ·  Girar la muñeca: guiñada',
    'Stick: gases y timón  ·  Agarre: soltar y recolocar la mano',
    'A/X: aerofreno  ·  B/Y: postcombustión  ·  Clic del stick: recentrar',
    'Apunta al planeta y mantén el gatillo: hipersalto a la superficie',
    'Pulsa A o X para cambiar a control por sticks',
  ],
  sticks: [
    'CONTROL: STICKS',
    'Stick derecho: cabeceo y alabeo',
    'Stick izquierdo: guiñada y acelerador',
    'Gatillos o agarres: disparo  ·  Clic del stick: recentrar',
    'Apunta al planeta y mantén el gatillo: hipersalto a la superficie',
    'Pulsa A o X para cambiar a control por palanca',
  ],
};

function irAMenu() {
  estado = MENU;
  tEstado = 0;
  hud.mostrarMensaje(
    'MISIÓN: DESTRUCTOR',
    ['Fase 1: destruye los generadores y después el puente.', 'Fase 2: salta al planeta y libéralo.', 'Pulsa el gatillo para iniciar misión'],
    undefined,
    AYUDA_CONTROL[entrada.modo],
  );
}

function iniciarMision() {
  if (enPlaneta) cambiarLugar(false); // toda misión empieza en órbita
  hipersalto.actualizar(0, 0, 0);
  cargaSalto = 0;
  fase = 1;
  planeta.nucleoVulnerable = false;
  planeta.nucleoDestruido = false;
  tCartel = 0;
  jugador.reiniciar();
  recentrar(); // la postura con la que aprietas el gatillo es el centro de la palanca
  entrada.reiniciarGases();
  enemigos.reiniciar();
  armas.reiniciar();
  efectos.reiniciar();
  hud.ocultarMensaje();
  hud.aviso('DERRIBA LOS GENERADORES DE ESCUDO', 5);
  sonido.iniciar();
  sonido.motorActivo(true);
  estado = JUGANDO;
  tEstado = 0;
}

function terminar(victoria) {
  estado = victoria ? VICTORIA : DERROTA;
  tEstado = 0;
  if (victoria) {
    hud.mostrarMensaje(
      '¡PLANETA LIBERADO!',
      ['Destructor eliminado y núcleo del castillo destruido.', '', 'Pulsa el gatillo para reiniciar'],
      '#8dff8d',
    );
    enemigos.retirada(); // los cazas que quedaban caen con la derrota de su bando
    sonido.reproducir('victoria');
  } else {
    hud.mostrarMensaje('CAZA DESTRUIDO', ['Misión fallida.', '', 'Pulsa el gatillo para reiniciar'], '#ff6a5a');
    efectos.explosion(jugador.pos, 2);
    sonido.reproducir('explosion', undefined, 3);
    sonido.reproducir('derrota');
    sonido.motorActivo(false);
    entrada.pulso('ambos', 1, 600);
  }
}

// === Fase 2 =================================================================

/** El destructor ha caído: la partida sigue. Cartel con la nueva orden. */
function iniciarFase2() {
  fase = 2;
  planeta.nucleoVulnerable = true;
  tCartel = 10;
  tRecordatorio = 25;
  hud.mostrarMensaje(
    'DESTRUCTOR ELIMINADO',
    [
      'FASE 2: LIBERA EL PLANETA',
      'Apunta el morro al planeta y mantén el gatillo para saltar.',
      'En la superficie, asalta el castillo: sus torretas y después el núcleo.',
    ],
    '#8dff8d',
  );
  sonido.reproducir('victoria');
}

/** Cartel temporal y recordatorios de la fase 2 mientras se sigue en órbita. */
function actualizarFase2(dt) {
  if (tCartel > 0) {
    tCartel -= dt;
    if (tCartel <= 0) hud.ocultarMensaje();
  }
  if (enPlaneta) return;
  tRecordatorio -= dt;
  if (tRecordatorio <= 0) {
    tRecordatorio = 25;
    hud.aviso('FASE 2: APUNTA AL PLANETA Y MANTÉN EL GATILLO', 5, CIAN);
  }
}

// === Hipersalto =============================================================

/** Cambia de escenario en un solo frame (se hace con la pantalla en blanco). */
function cambiarLugar(aPlaneta) {
  enPlaneta = aPlaneta;
  efectos.ambiente(aPlaneta);
  efectos.reiniciar();
  armas.reiniciar();
  planeta.mostrar(aPlaneta);
  enemigos.irA(aPlaneta ? planeta : null);
  if (aPlaneta) planeta.colocarJugador(jugador);
  else jugador.situar(...CFG.jugador.inicio); // de vuelta, frente al crucero
}

/** ¿Hay algún enemigo cerca del centro de la mira? (entonces el gatillo es para disparar) */
function enemigoEnMira() {
  const comprobar = (lista) => {
    for (let i = 0; i < lista.length; i++) {
      const e = lista[i];
      if (!e.vivo) continue;
      _v.subVectors(e.pos, jugador.pos);
      const dist = _v.length();
      if (dist < 3000 && _v.dot(jugador.adelante) > dist * COS_MIRA) return true;
    }
    return false;
  };
  return comprobar(enemigos.cazas) || comprobar(enemigos.modulos);
}

/**
 * Durante el combate: si la nave apunta al destino del salto (el planeta en
 * órbita; el cielo en la superficie), mantener el gatillo carga el
 * hiperimpulsor. Soltarlo o desviarse cancela la carga.
 */
function comprobarSalto(dt) {
  let listo;
  let texto;
  if (enPlaneta) {
    const altura = jugador.pos.y - planeta.altura(jugador.pos.x, jugador.pos.z);
    listo = jugador.adelante.y > CFG.salto.conoRegreso && altura > CFG.salto.altitudRegreso;
    texto = 'MANTÉN EL GATILLO: VOLVER A ÓRBITA';
  } else {
    listo = jugador.adelante.dot(DIR_PLANETA) > COS_SALTO && !enemigoEnMira();
    texto = 'PLANETA EN RUMBO · MANTÉN EL GATILLO: SALTO';
  }
  if (!listo) {
    cargaSalto = 0;
    return;
  }
  if (!entrada.disparo && !entrada.salto) {
    cargaSalto = 0;
    hud.indicacion(texto, CIAN);
    return;
  }
  cargaSalto += dt * (entrada.salto ? 4 : 1); // la tecla H es un atajo rápido de escritorio
  const fraccion = Math.min(1, cargaSalto / CFG.salto.carga);
  hud.indicacion('HIPERIMPULSOR: CARGANDO', CIAN, fraccion);
  entrada.pulso('ambos', 0.2 + 0.5 * fraccion, 40);
  if (fraccion >= 1) iniciarSalto(!enPlaneta);
}

function iniciarSalto(aPlaneta) {
  estado = SALTO;
  tEstado = 0;
  cargaSalto = 0;
  if (tCartel > 0) {
    tCartel = 0;
    hud.ocultarMensaje();
  }
  salto.aPlaneta = aPlaneta;
  salto.cambiado = false;
  armas.reiniciar(); // nada puede alcanzarte durante el salto
  if (aPlaneta) planeta.preparar(); // mundo nuevo: se genera mientras dura el túnel
  hud.aviso('HIPERSALTO', 2.2, CIAN);
  sonido.reproducir('cargaSalto');
}

/** Un frame de la secuencia de salto: estelas, fundido a blanco, cambio y llegada. */
function actualizarSalto(dt) {
  jugador.actualizar(dt, null); // sin control: la nave sigue recta
  let fuerza;
  let blanco;
  if (!salto.cambiado) {
    if (salto.aPlaneta) planeta.generar(3); // el terreno se construye durante el túnel
    fuerza = Math.min(1, tEstado / T_CARGA);
    blanco = Math.max(0, Math.min(1, (tEstado - T_CARGA) / T_BLANCO));
    entrada.pulso('ambos', 0.15 + 0.6 * fuerza, 50);
    // El cambio espera a que la pantalla esté en blanco y el terreno, listo.
    if (blanco >= 1 && (!salto.aPlaneta || planeta.pendientes === 0)) {
      cambiarLugar(salto.aPlaneta);
      salto.cambiado = true;
      salto.tCambio = tEstado;
      sonido.reproducir('salto');
      entrada.pulso('ambos', 1, 400);
    }
  } else {
    const f = (tEstado - salto.tCambio) / T_SALIDA;
    fuerza = Math.max(0, 1 - f * 1.5);
    blanco = Math.max(0, 1 - f);
    if (f >= 1) {
      estado = JUGANDO;
      tEstado = 0;
      if (enPlaneta && fase === 2) {
        hud.aviso('ASALTA EL CASTILLO: TORRETAS Y DESPUÉS EL NÚCLEO', 7, '#ffd27a');
      } else if (enPlaneta) hud.aviso('PARA VOLVER: APUNTA AL CIELO Y MANTÉN EL GATILLO', 7, CIAN);
      else hud.aviso('DE VUELTA EN ÓRBITA', 3, CIAN);
    }
  }
  hipersalto.actualizar(dt, fuerza, blanco);
}

// === Conexiones entre módulos (eventos) =====================================

// Vibración corta y seca al disparar.
armas.alDisparar = () => entrada.pulso('ambos', 0.35, 25);
armas.alAcertar = () => hud.marcarImpacto();

// Vibración fuerte, destello y sonido al recibir un impacto.
jugador.alImpacto = (cantidad, absorbido) => {
  entrada.pulso('ambos', absorbido ? 0.7 : 1, absorbido ? 120 : 220);
  hud.destello(absorbido ? 0.4 : 1);
  sonido.reproducir('impacto');
  if (jugador.casco < 35) sonido.reproducir('alerta');
};

function alEvento(tipo, a, b) {
  switch (tipo) {
    case 'explosion': {
      sonido.reproducir('explosion', a, b);
      // Onda expansiva: vibra más cuanto más cerca y más grande sea la explosión.
      const alcance = 120 + b * 110;
      const dist = a.distanceTo(jugador.pos);
      if (dist < alcance) {
        const f = 1 - dist / alcance;
        entrada.pulso('ambos', 0.3 + 0.7 * f, 120 + 250 * f);
      }
      break;
    }
    case 'torreta':
      sonido.reproducir('torreta', a);
      break;
    case 'disparoCaza':
      sonido.reproducir('laserEnemigo', a);
      break;
    case 'generadorCaido':
      hud.aviso(`GENERADOR DESTRUIDO: QUEDA ${a}`, 4, '#8dff8d');
      break;
    case 'escudosCaidos':
      hud.aviso('BARRERA CAÍDA: ATACA EL PUENTE', 6, '#8dff8d');
      sonido.reproducir('escudoCae', a);
      sonido.reproducir('alerta');
      break;
    case 'refuerzos':
      hud.aviso(`EL CRUCERO LANZA ${a} CAZAS DE REFUERZO`, 3.5, '#ff8a6a');
      break;
    case 'agonia':
      hud.aviso('PUENTE DESTRUIDO: ¡ALÉJATE DEL CRUCERO!', 5, '#ffd27a');
      break;
    case 'ruptura':
      // El casco se parte: la sacudida se nota desde cualquier distancia razonable.
      sonido.reproducir('explosion', a, 3);
      entrada.pulso('ambos', 1, 700);
      break;
    case 'puenteBlindado':
      hud.aviso('PUENTE BLINDADO: DESTRUYE LOS GENERADORES', 2.5, '#ff8a6a');
      break;
    case 'oleada':
      if (a > 1 && b > 0) hud.aviso(`OLEADA ${a}: ${b} CAZAS ENTRANTES`, 3, '#ff8a6a');
      break;
    case 'perseguidores':
      hud.aviso(a > 1 ? `¡${a} CAZAS TE HAN SEGUIDO!` : 'OTRO CAZA ENTRA EN LA ATMÓSFERA', 3.5, '#ff8a6a');
      sonido.reproducir('alerta');
      break;
    case 'torretaDestruida':
      hud.aviso(`TORRETA DESTRUIDA  ·  TOTAL ${a}`, 3, '#8dff8d');
      break;
    case 'torretaCastillo':
      if (a > 0) hud.aviso(`TORRETA DEL CASTILLO DESTRUIDA: QUEDAN ${a}`, 3.5, '#8dff8d');
      break;
    case 'escudoNucleoCaido':
      hud.aviso(fase === 2 ? 'ESCUDO CAÍDO: ¡DESTRUYE EL NÚCLEO!' : 'CASTILLO SIN TORRETAS', 6, '#8dff8d');
      sonido.reproducir('escudoCae', a);
      sonido.reproducir('alerta');
      break;
    case 'nucleoBlindado':
      hud.aviso(
        a < 0 ? 'NÚCLEO BLINDADO: ANTES, EL DESTRUCTOR' : `NÚCLEO BLINDADO: QUEDAN ${a} TORRETAS DEL CASTILLO`,
        2.5, '#ff8a6a',
      );
      break;
    case 'nucleoDestruido':
      entrada.pulso('ambos', 1, 700);
      break;
    default:
      break;
  }
}
enemigos.alEvento = alEvento;
planeta.alEvento = alEvento;

// === Eventos del navegador / sesión XR ======================================

window.addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camara.aspect = window.innerWidth / window.innerHeight;
  camara.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// El AudioContext solo puede arrancar tras un gesto del usuario.
window.addEventListener('pointerdown', () => sonido.iniciar());
window.addEventListener('keydown', () => sonido.iniciar());

renderer.xr.addEventListener('sessionstart', () => {
  sonido.iniciar();
  recentrarEn = 3;
  document.getElementById('ayuda')?.remove();
});
renderer.xr.addEventListener('sessionend', () => {
  recentrar();
});

// === Bucle principal ========================================================

const datosHud = {
  escudo: 0, casco: 0, objetivos: 0, cazas: 0, rapidez: 0, escudoCrucero: true,
  potencia: 0, enPlaneta: false, altitud: 0, nucleoExpuesto: false, meta: 0,
};
let tAnterior = 0;
let contactoPrevio = false;

function bucle(tiempoMs) {
  // dt acotado: si el visor se pausa o hay un tirón, la simulación no "salta".
  const dt = Math.min((tiempoMs - tAnterior) / 1000, 1 / 30) || 0;
  tAnterior = tiempoMs;
  tEstado += dt;

  entrada.actualizar(dt);

  if (recentrarEn > 0 && --recentrarEn === 0) recentrar();
  if (entrada.recentrarPulsado) recentrar();
  // Mientras se mantiene el agarre, la palanca está suelta: se avisa en el HUD.
  if (entrada.embragado && estado === JUGANDO) hud.indicacion('PALANCA SUELTA: RECOLOCA LA MANO', '#ffd27a');

  switch (estado) {
    case MENU:
      if (entrada.cambioModoPulsado) {
        entrada.alternarModo();
        irAMenu(); // redibuja el panel con los controles del nuevo esquema
      }
      if (entrada.disparoPulsado) iniciarMision();
      break;

    case JUGANDO: {
      jugador.actualizar(dt, entrada);

      // Roce con el casco del crucero: empuje + daño continuo + vibración.
      const contacto = enemigos.colisionJugador(jugador, dt);
      if (contacto) {
        entrada.pulso('ambos', 0.9, 60);
        if (!contactoPrevio) {
          hud.destello(1);
          sonido.reproducir('impacto');
        }
      }
      contactoPrevio = contacto;

      enemigos.actualizar(dt, jugador);
      armas.actualizarCanones(dt, jugador, entrada.disparo);
      armas.actualizar(dt, jugador, enemigos);

      if (!jugador.vivo) terminar(false);
      else if (fase === 2 && planeta.nucleoDestruido) terminar(true);
      else {
        if (fase === 1 && enemigos.destruido) iniciarFase2();
        if (fase === 2) actualizarFase2(dt);
        comprobarSalto(dt);
      }
      break;
    }

    case SALTO:
      actualizarSalto(dt);
      break;

    case VICTORIA:
      // El jugador puede seguir volando entre los restos, ya sin armas.
      jugador.actualizar(dt, entrada);
      enemigos.colisionJugador(jugador, dt);
      enemigos.actualizar(dt, jugador);
      armas.actualizar(dt, jugador, enemigos);
      if (tEstado > 2 && entrada.disparoPulsado) iniciarMision();
      break;

    case DERROTA:
      // La nave queda inerte; el resto del mundo sigue vivo de fondo.
      enemigos.actualizar(dt, jugador);
      armas.actualizar(dt, jugador, enemigos);
      if (tEstado > 1.5 && entrada.disparoPulsado) iniciarMision();
      break;

    default:
      break;
  }

  // La superficie se actualiza siempre que se esté en ella (también en el salto de vuelta).
  if (enPlaneta) planeta.actualizar(dt, jugador, estado === JUGANDO);

  efectos.actualizar(dt, jugador.pos);
  jugador.actualizarPantallas(dt);

  datosHud.escudo = jugador.escudo;
  datosHud.casco = jugador.casco;
  datosHud.objetivos = enPlaneta ? planeta.torretasCastillo : enemigos.objetivosRestantes;
  datosHud.enPlaneta = enPlaneta;
  datosHud.nucleoExpuesto = enPlaneta && !planeta.nucleoBlindado;
  datosHud.meta = fase === 2 ? 1 : 0;
  if (enPlaneta) datosHud.altitud = jugador.pos.y - planeta.altura(jugador.pos.x, jugador.pos.z);
  datosHud.cazas = enemigos.cazasVivos;
  datosHud.rapidez = jugador.rapidez;
  datosHud.potencia = (entrada.acelerador + 1) / 2; // posición de la palanca de gases
  datosHud.escudoCrucero = enemigos.escudoActivo;
  hud.actualizarRadar(jugador, enemigos); // antes: elige el blanco que pinta actualizar()
  hud.actualizar(dt, datosHud);
  hud.actualizarMinimapa(enPlaneta && estado !== MENU, jugador, planeta, enemigos);

  sonido.actualizar(jugador, enemigos, estado !== MENU);
  if (estado === JUGANDO || estado === VICTORIA) sonido.ajustarMotor(jugador.potencia);
  else if (estado === SALTO) sonido.ajustarMotor(1.6); // el motor aúlla durante el salto

  renderer.render(escena, camara);
}

irAMenu();
renderer.setAnimationLoop(bucle);

// Acceso desde la consola del navegador para depurar (solo en desarrollo).
if (import.meta.env.DEV) {
  window.__juego = {
    CFG, renderer, escena, camara, jugador, enemigos, armas, efectos, hud, entrada, sonido, planeta,
    get estado() { return estado; },
    get enPlaneta() { return enPlaneta; },
    iniciarMision,
    iniciarSalto,
  };
}
