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
