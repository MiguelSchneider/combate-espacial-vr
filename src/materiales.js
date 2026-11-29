// ---------------------------------------------------------------------------
// materiales.js — Materiales PBR compartidos.
//
// Un ÚNICO material de blindaje para crucero, cazas y nave del jugador: la
// escala de la textura va en las UV de cada geometría (ver `uvMundo`) y el
// tono lo da el color por vértice. Compartir material = un solo shader
// compilado y menos cambios de estado por frame.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';
import { texturasCasco } from './texturas.js';

const G = CFG.graficos;

// --- Focos del destructor ---------------------------------------------------
// Luces locales que iluminan la panza del crucero. NO son luces de la escena:
// se calculan dentro del shader del blindaje como un término emisivo difuso
// (producto escalar + atenuación, sin especular). Así cuestan una fracción de
// lo que costarían 14 PointLight reales y solo se evalúan cerca del crucero.
export const MAX_FOCOS = 14;
export const ALCANCE_FOCO = 115; // metros

/** Uniformes compartidos: enemies.js coloca los focos y regula su potencia. */
export const focos = {
  uFocos: { value: Array.from({ length: MAX_FOCOS }, () => new THREE.Vector3(0, -1e6, 0)) },
  uFocoColor: { value: new THREE.Color(0.78, 0.9, 1.0) },
  uFocoPotencia: { value: 0 },
};

function inyectarFocos(material) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, focos);

    // Vértices: posición en el mundo (respetando el instanciado de los cazas).
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPosMundo;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 posFoco = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          posFoco = instanceMatrix * posFoco;
        #endif
        vPosMundo = (modelMatrix * posFoco).xyz;`,
      );

    // Fragmentos: suma de los focos sobre la normal ya perturbada por el relieve.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPosMundo;
        uniform vec3 uFocos[${MAX_FOCOS}];
        uniform vec3 uFocoColor;
        uniform float uFocoPotencia;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Solo cerca del crucero (que está en el origen): el resto sale por la rama barata.
        if (uFocoPotencia > 0.0 && abs(vPosMundo.x) < 620.0 && abs(vPosMundo.y + 30.0) < 200.0 && abs(vPosMundo.z) < 250.0) {
          vec3 nMundo = inverseTransformDirection(normal, viewMatrix);
          float suma = 0.0;
          for (int i = 0; i < ${MAX_FOCOS}; i++) {
            vec3 L = uFocos[i] - vPosMundo;
            float d2 = dot(L, L);
            float a = max(0.0, 1.0 - d2 / ${(ALCANCE_FOCO * ALCANCE_FOCO).toFixed(1)});
            suma += a * a * max(dot(nMundo, L * inversesqrt(d2 + 0.01)), 0.0);
          }
          totalEmissiveRadiance += diffuseColor.rgb * uFocoColor * (suma * uFocoPotencia);
        }`,
      );
  };
}

// --- Daños visibles -----------------------------------------------------------
// Cada pieza dañable (secciones del casco, torretas, generadores, puente) lleva
// una lista de "mordiscos": esferas en coordenadas locales de la pieza. El
// shader DESCARTA los píxeles que caen dentro, de modo que el blindaje
// desaparece de verdad y por el boquete se ve el interior (las caras traseras,
// pintadas de negro quemado). El borde se cuantiza en celdas cúbicas para que
// el destrozo tenga aristas, y alrededor quedan chapa chamuscada y brasas.
export const MAX_DANOS = 24;

/**
 * Añade a un MeshStandardMaterial la capacidad de mostrar boquetes.
 * Devuelve el mismo material, con `material.danos` = uniformes propios
 * ({ uDanos: vec4[] (xyz local, w radio; radio 0 = hueco libre), uNumDanos, uCelda }).
 * `uNumDanos` solo lo usa el código JS para llevar la cuenta; el shader no lo lee.
 * Todos los materiales así tratados comparten un único programa de shader.
 * @param {THREE.MeshStandardMaterial} material
 * @param {number} celda lado en metros de los "cubos" del borde del boquete
 */
export function conDanos(material, celda) {
  if (!G.danosVisibles) {
    // Interruptor de seguridad: sin boquetes, el material queda como estaba.
    material.danos = { uDanos: { value: [] }, uNumDanos: { value: 0 } };
    return material;
  }
  const u = {
    uDanos: { value: Array.from({ length: MAX_DANOS }, () => new THREE.Vector4()) },
    uNumDanos: { value: 0 },
    uCelda: { value: celda },
  };
  const previo = material.onBeforeCompile; // p. ej. la inyección de los focos
  const conFocos = material.userData.focos === true;
  material.side = THREE.DoubleSide; // por los boquetes se ve el interior
  material.onBeforeCompile = (shader, renderer) => {
    if (conFocos) previo(shader, renderer);
    Object.assign(shader.uniforms, u);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPosLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPosLocal = transformed;');

    // GLSL deliberadamente conservador (los compiladores de GPU móvil son
    // delicados): bucle de longitud fija sin `break`, un solo `discard` fuera
    // del bucle y nada de variables globales. Los huecos sin usar tienen
    // radio 0 y no hacen nada.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPosLocal;
        uniform vec4 uDanos[${MAX_DANOS}];
        uniform float uCelda;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        vec3 danoIndice = floor(vPosLocal / uCelda);
        vec3 danoCelda = (danoIndice + 0.5) * uCelda;
        float danoAzar = fract(sin(dot(danoIndice, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float danoBorde = 0.0; // 0 = chapa intacta, 1 = justo en el borde de un boquete
        float danoHueco = 0.0;
        for (int i = 0; i < ${MAX_DANOS}; i++) {
          vec4 dano = uDanos[i];
          float dist = distance(danoCelda, dano.xyz);
          float radio = dano.w * (0.72 + 0.45 * danoAzar);
          float activo = step(0.001, dano.w);
          danoHueco = max(danoHueco, activo * step(dist, radio));
          danoBorde = max(danoBorde, activo * (1.0 - (dist - radio) / (dano.w * 0.6 + uCelda)));
        }
        if (danoHueco > 0.5) discard;
        danoBorde = clamp(danoBorde, 0.0, 1.0);`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= mix(1.0, 0.1, danoBorde); // chapa chamuscada
        if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.025, 0.02, 0.018); // interior quemado`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Brasas: metal al rojo en el borde, con brillo distinto en cada celda.
        float brasa = danoBorde * danoBorde * danoBorde;
        totalEmissiveRadiance += vec3(1.0, 0.3, 0.06) * (brasa * brasa * (0.15 + 1.1 * danoAzar * danoAzar));
        if (!gl_FrontFacing) totalEmissiveRadiance = vec3(0.55, 0.13, 0.03) * (0.08 + danoBorde);`,
      );
  };
  material.customProgramCacheKey = () => `danos${conFocos ? '-focos' : ''}`;
  material.danos = u;
  return material;
}

/** Variante del blindaje con daños visibles: una instancia por pieza dañable. */
export function materialBlindajeDanos(celda) {
  const m = materialBlindaje().clone(); // comparte texturas con el original
  if (G.focos) {
    inyectarFocos(m);
    m.userData.focos = true;
  }
  return conDanos(m, celda);
}

let _blindaje = null;

/** Metal pintado con paneles, juntas y desgaste. Requiere geometría con UV y color. */
export function materialBlindaje() {
  if (_blindaje) return _blindaje;
  const t = texturasCasco({
    tam: G.texturaCasco,
    anisotropia: G.anisotropia,
    conRelieve: G.relieve,
  });
  _blindaje = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: t.map,
    roughnessMap: t.rugosidad,
    metalnessMap: t.rugosidad, // misma textura: G = rugosidad, B = metal
    roughness: 1,
    metalness: 0.5,
    normalMap: t.normal,
    envMapIntensity: G.reflejos ? 1 : 0,
  });
  if (t.normal) _blindaje.normalScale.set(1, 1);
  if (G.focos) inyectarFocos(_blindaje);
  return _blindaje;
}

/** Material sin iluminación para luces, ventanas y toberas (no pasa por el mapeo de tonos). */
export function materialLuz(opciones = {}) {
  return new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, ...opciones });
}
