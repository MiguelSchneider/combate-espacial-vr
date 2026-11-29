// ---------------------------------------------------------------------------
// main.js — Punto de entrada: renderer WebXR, escena, máquina de estados y
// bucle principal. Aquí solo se CONECTAN los módulos; la lógica vive en ellos.
//
// Estados:  MENU -> JUGANDO -> VICTORIA | DERROTA -> (gatillo) -> JUGANDO
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';

import { CFG } from './config.js';
import { Entrada } from './input.js';
import { Sonido } from './audio.js';
import { Efectos } from './effects.js';
import { Jugador } from './player.js';
import { Armas } from './weapons.js';
import { Enemigos } from './enemies.js';
import { Hud } from './hud.js';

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

let estado = MENU;
let tEstado = 0; // segundos en el estado actual
let recentrarEn = 0; // frames que faltan para recentrar (la pose XR tarda un frame en llegar)

// Resumen de controles de cada esquema, para el panel del menú.
const AYUDA_CONTROL = {
  palanca: [
    'CONTROL: PALANCA  ·  el mando es la palanca del avión',
    'Inclinar: cabeceo y alabeo  ·  Girar la muñeca: guiñada',
    'Stick: gases y timón  ·  Agarre: soltar y recolocar la mano',
    'A/X: aerofreno  ·  B/Y: postcombustión  ·  Clic del stick: recentrar',
    'Pulsa A o X para cambiar a control por sticks',
  ],
  sticks: [
    'CONTROL: STICKS',
    'Stick derecho: cabeceo y alabeo',
    'Stick izquierdo: guiñada y acelerador',
    'Gatillos o agarres: disparo  ·  Clic del stick: recentrar',
    'Pulsa A o X para cambiar a control por palanca',
  ],
};

function irAMenu() {
  estado = MENU;
  tEstado = 0;
  hud.mostrarMensaje(
    'MISIÓN: DESTRUCTOR',
    ['Destruye los generadores y después el puente.', 'Pulsa el gatillo para iniciar misión'],
    undefined,
    AYUDA_CONTROL[entrada.modo],
  );
}

function iniciarMision() {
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
    hud.mostrarMensaje('¡VICTORIA!', ['Crucero enemigo destruido.', '', 'Pulsa el gatillo para reiniciar'], '#8dff8d');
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

enemigos.alEvento = (tipo, a, b) => {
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
    default:
      break;
  }
};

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

const datosHud = { escudo: 0, casco: 0, objetivos: 0, cazas: 0, rapidez: 0, escudoCrucero: true };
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
  if (entrada.embragado && estado === JUGANDO) hud.aviso('PALANCA SUELTA: RECOLOCA LA MANO', 0.25, '#7fe9ff');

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
      else if (enemigos.destruido) terminar(true);
      break;
    }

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

  efectos.actualizar(dt, jugador.pos);

  datosHud.escudo = jugador.escudo;
  datosHud.casco = jugador.casco;
  datosHud.objetivos = enemigos.objetivosRestantes;
  datosHud.cazas = enemigos.cazasVivos;
  datosHud.rapidez = jugador.rapidez;
  datosHud.escudoCrucero = enemigos.escudoActivo;
  hud.actualizarRadar(jugador, enemigos); // antes: elige el blanco que pinta actualizar()
  hud.actualizar(dt, datosHud);

  sonido.actualizar(jugador, enemigos, estado !== MENU);
  if (estado === JUGANDO || estado === VICTORIA) sonido.ajustarMotor(jugador.potencia);

  renderer.render(escena, camara);
}

irAMenu();
renderer.setAnimationLoop(bucle);

// Acceso desde la consola del navegador para depurar (solo en desarrollo).
if (import.meta.env.DEV) {
  window.__juego = {
    CFG, renderer, escena, camara, jugador, enemigos, armas, efectos, hud, entrada, sonido,
    get estado() { return estado; },
    iniciarMision,
  };
}
