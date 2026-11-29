// ---------------------------------------------------------------------------
// salto.js — Efecto visual del hipersalto.
//
// Dos piezas que cuelgan de la nave (se mueven con la cabina, que es la
// referencia fija del jugador: así el efecto no marea):
//   - Estelas: 1 LineSegments con cientos de trazos que pasan hacia atrás y se
//     estiran con la velocidad. Todo el movimiento se calcula en el shader.
//   - Fogonazo: esfera vista por dentro que lleva la imagen a blanco. Tapa el
//     instante en que se cambia de escenario (y el tirón de compilar shaders).
// ---------------------------------------------------------------------------
import * as THREE from 'three';

const N_ESTELAS = 520;
const TUNEL = 520; // longitud del tramo que recorren las estelas (m)

export class Hipersalto {
  /** @param {THREE.Group} nave grupo de la nave del jugador */
  constructor(nave) {
    const pos = new Float32Array(N_ESTELAS * 2 * 3);
    const extremo = new Float32Array(N_ESTELAS * 2);
    const brillo = new Float32Array(N_ESTELAS * 2);
    for (let i = 0; i < N_ESTELAS; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 5 + Math.pow(Math.random(), 0.7) * 60;
      const z = Math.random() * TUNEL;
      const b = 0.35 + Math.random() * 0.65;
      for (let e = 0; e < 2; e++) {
        const o = (i * 2 + e) * 3;
        pos[o] = Math.cos(ang) * r;
        pos[o + 1] = Math.sin(ang) * r;
        pos[o + 2] = z;
        extremo[i * 2 + e] = e;
        brillo[i * 2 + e] = b;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aExtremo', new THREE.BufferAttribute(extremo, 1));
    geo.setAttribute('aBrillo', new THREE.BufferAttribute(brillo, 1));

    this._mat = new THREE.ShaderMaterial({
      uniforms: {
        uAvance: { value: 0 }, // metros recorridos
        uLargo: { value: 0 }, // longitud de cada trazo
        uFuerza: { value: 0 }, // 0..1 opacidad global
      },
      vertexShader: /* glsl */ `
        attribute float aExtremo;
        attribute float aBrillo;
        uniform float uAvance;
        uniform float uLargo;
        uniform float uFuerza;
        varying float vAlfa;
        void main() {
          vec3 p = position;
          // Las estelas vienen de delante (-Z) y pasan hacia atrás, en bucle.
          float z = mod(p.z + uAvance * (0.6 + aBrillo * 0.8), ${TUNEL.toFixed(1)});
          p.z = z - ${(TUNEL - 60).toFixed(1)} - aExtremo * uLargo * (0.5 + aBrillo);
          // Se desvanecen al fondo del túnel y la cola es más tenue que la cabeza.
          float lejos = smoothstep(0.0, 120.0, z);
          vAlfa = uFuerza * aBrillo * lejos * (1.0 - 0.75 * aExtremo);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlfa;
        void main() {
          gl_FragColor = vec4(vec3(0.62, 0.84, 1.0) * vAlfa, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this._estelas = new THREE.LineSegments(geo, this._mat);
    this._estelas.frustumCulled = false;
    this._estelas.visible = false;
    nave.add(this._estelas);

    this._fogonazo = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 12, 8),
      new THREE.MeshBasicMaterial({
        color: 0xdff1ff,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    this._fogonazo.renderOrder = 30;
    this._fogonazo.visible = false;
    nave.add(this._fogonazo);

    this._avance = 0;
  }

  /**
   * @param {number} dt
   * @param {number} fuerza 0..1: intensidad de las estelas (0 las oculta)
   * @param {number} blanco 0..1: opacidad del fogonazo
   */
  actualizar(dt, fuerza, blanco) {
    const visible = fuerza > 0.001;
    this._estelas.visible = visible;
    if (visible) {
      this._avance += dt * (120 + 900 * fuerza);
      this._mat.uniforms.uAvance.value = this._avance % 100000;
      this._mat.uniforms.uLargo.value = 4 + 150 * fuerza * fuerza;
      this._mat.uniforms.uFuerza.value = Math.min(1, fuerza * 1.5);
    }
    this._fogonazo.visible = blanco > 0.001;
    this._fogonazo.material.opacity = Math.min(1, blanco);
  }
}
