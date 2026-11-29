// ---------------------------------------------------------------------------
// effects.js — Entorno e iluminación, y efectos con pooling.
//
// Entorno:
//   - Cielo equirectangular procedural (Vía Láctea, nebulosas) como fondo.
//   - Mapa de entorno prefiltrado (PMREM) derivado de ese cielo, con el sol y
//     el planeta añadidos: es lo que reflejan los metales.
//   - Sol (sprite con halo), planeta texturizado con atmósfera y estrellas nítidas.
//
// Efectos (cero reservas de memoria durante la partida):
//   - Partículas: UN Points con shader propio y tamaño por partícula. Sirve
//     para bolas de fuego, chispas y "resplandores" de un solo frame (halos de
//     láseres, toberas y generadores), que sustituyen a un bloom de posproceso
//     que en WebXR sería demasiado caro.
//   - Fragmentos metálicos instanciados y destellos esféricos.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CFG } from './config.js';
import { texturaCielo, texturaPlaneta, texturaSol, texturaAnillo } from './texturas.js';
import { materialBlindaje } from './materiales.js';

const G = CFG.graficos;

const MAX_PARTICULAS = 900;
const MAX_RESPLANDORES = 340; // halos de un frame: láseres + toberas + generadores
const MAX_FRAGMENTOS = 64;
const MAX_DESTELLOS = 6;

// Parámetros por nivel de explosión: 0 = chispazo, 1 = caza, 2 = módulo, 3 = enorme.
// `radio` es el tamaño de la bola de fuego en metros.
const NIVELES = [
  { radio: 3, fuego: 3, chispas: 6, rapidez: 25, vida: 0.4, destello: 0, fragmentos: 0 },
  { radio: 13, fuego: 7, chispas: 26, rapidez: 45, vida: 1.1, destello: 16, fragmentos: 7 },
  { radio: 30, fuego: 10, chispas: 44, rapidez: 70, vida: 1.6, destello: 38, fragmentos: 11 },
  { radio: 62, fuego: 13, chispas: 70, rapidez: 110, vida: 2.3, destello: 85, fragmentos: 15 },
];

// Dirección HACIA el sol y posición del planeta (relativa al jugador).
// Elegidas para que el crucero reciba luz lateral (volumen y contraste) y el
// planeta se vea en fase, con su terminador día/noche.
export const DIR_SOL = new THREE.Vector3(0.8, 0.45, 0.4).normalize();
export const POS_PLANETA = new THREE.Vector3(3800, -1500, -4200);
const RADIO_PLANETA = 1700;

const TIPO_FUEGO = 0; // color según la edad: blanco -> naranja -> rojo oscuro
const TIPO_TINTE = 1; // color fijo que se apaga

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _eje = new THREE.Vector3();
const _color = new THREE.Color();
const _tam = new THREE.Vector2();

/** Coordenadas de canvas equirectangular para una dirección (convenio de Three.js). */
function aEquirect(dir, ancho, alto) {
  const u = Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5;
  const v = Math.asin(Math.max(-1, Math.min(1, dir.y))) / Math.PI + 0.5;
  return [u * ancho, (1 - v) * alto];
}

export class Efectos {
  /**
   * @param {THREE.Scene} escena
   * @param {THREE.WebGLRenderer} renderer necesario para prefiltrar el entorno
   */
  constructor(escena, renderer) {
    this._crearEntorno(escena, renderer);
    this._crearParticulas(escena);
    this._crearFragmentos(escena);
    this._crearDestellos(escena);
  }

  // --- Entorno -------------------------------------------------------------

  _crearEntorno(escena, renderer) {
    // Luz principal: sol duro y blanco-cálido. El relleno es mínimo, como en
    // el espacio: las caras en sombra quedan muy oscuras y eso da realismo.
    const sol = new THREE.DirectionalLight(0xfff1e0, 4.6);
    sol.position.copy(DIR_SOL);
    escena.add(sol);
    this._luzAmbiente = new THREE.HemisphereLight(0x5a6c96, 0x0d0d16, 0.6);
    escena.add(this._luzAmbiente);
    this._escena = escena;

    // Fondo: cielo procedural.
    const cielo = texturaCielo({ ancho: G.cielo });
    escena.background = cielo;
    this._cieloEspacio = cielo;

    // Entorno para reflejos: el mismo cielo, realzado, con el sol y el brillo
    // azulado del planeta pintados encima. Se prefiltra una sola vez.
    if (G.reflejos) {
      const w = 1024, h = 512;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(cielo.image, 0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(cielo.image, 0, 0, w, h); // duplica el brillo del cielo
      const mancha = (dir, radio, color) => {
        const [x, y] = aEquirect(dir, w, h);
        // Se dibuja también desplazada una vuelta, por si cae en la costura.
        for (const dx of [-w, 0, w]) {
          const g = ctx.createRadialGradient(x + dx, y, 0, x + dx, y, radio);
          g.addColorStop(0, color);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x + dx - radio, y - radio, radio * 2, radio * 2);
        }
      };
      mancha(DIR_SOL, 150, 'rgba(255,236,205,1)');
      mancha(DIR_SOL, 40, 'rgba(255,255,255,1)');
      mancha(_p.copy(POS_PLANETA).normalize(), 190, 'rgba(70,120,210,0.8)');
      const entorno = new THREE.CanvasTexture(c);
      entorno.colorSpace = THREE.SRGBColorSpace;
      entorno.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      escena.environment = pmrem.fromEquirectangular(entorno).texture;
      escena.environmentIntensity = 1.1;
      pmrem.dispose();
      entorno.dispose();
    }

    // Todo lo "infinitamente lejano" cuelga de un grupo que sigue al jugador
    // (solo en posición), de modo que nunca se puede alcanzar.
    this.fondo = new THREE.Group();
    escena.add(this.fondo);

    // Estrellas brillantes como puntos nítidos (las débiles van en la textura).
    const N = 1400;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      _p.randomDirection().multiplyScalar(5000);
      _p.toArray(pos, i * 3);
      const brillo = 0.35 + Math.pow(Math.random(), 3) * 0.65;
      const tinte = Math.random();
      col[i * 3] = brillo * (0.8 + 0.2 * tinte);
      col[i * 3 + 1] = brillo * 0.88;
      col[i * 3 + 2] = brillo * (1 - 0.25 * tinte);
    }
    const geoEstrellas = new THREE.BufferGeometry();
    geoEstrellas.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geoEstrellas.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const estrellas = new THREE.Points(
      geoEstrellas,
      new THREE.PointsMaterial({
        size: 1.7,
        sizeAttenuation: false,
        vertexColors: true,
        toneMapped: false,
        depthWrite: false,
      }),
    );
    estrellas.frustumCulled = false;
    this.fondo.add(estrellas);

    // Sol: sprite con núcleo, halo y rayos.
    const discoSol = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texturaSol(),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    discoSol.position.copy(DIR_SOL).multiplyScalar(6500);
    discoSol.scale.setScalar(3400);
    this.fondo.add(discoSol);

    this._crearPlaneta();
  }

  /**
   * Planeta con anillos. Tres mallas dentro de un grupo inclinado:
   *   - Superficie: shader propio (textura + sol + sombra que proyectan los anillos).
   *   - Atmósfera: brillo en el limbo del lado iluminado.
   *   - Anillos: disco con miles de bandas, translúcido, con la sombra del planeta.
   * Las dos sombras se calculan analíticamente en el shader (una intersección
   * rayo-esfera y una rayo-plano): cuestan casi nada y son exactas.
   */
  _crearPlaneta() {
    const R = RADIO_PLANETA;
    const R_INT = R * 1.28;
    const R_EXT = R * 2.35;

    // Eje del planeta (normal del plano de los anillos), en coordenadas de mundo.
    const eje = new THREE.Vector3(0.15, 1, 0.25).normalize();
    const grupo = new THREE.Group();
    grupo.position.copy(POS_PLANETA);
    grupo.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), eje);
    this.fondo.add(grupo);

    const bandas = texturaAnillo();
    const comunes = {
      uSol: { value: DIR_SOL },
      uEje: { value: eje },
      uBandas: { value: bandas },
      uRadios: { value: new THREE.Vector3(R, R_INT, R_EXT) },
    };

    // --- Superficie ---
    const planeta = new THREE.Mesh(
      new THREE.SphereGeometry(R, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: {
          ...comunes,
          uMapa: { value: texturaPlaneta({ ancho: G.planeta, anisotropia: G.anisotropia }) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vRel; // posición respecto al centro del planeta, en ejes de mundo
          void main() {
            vUv = uv;
            vNormal = normalize(mat3(modelMatrix) * normal);
            vRel = mat3(modelMatrix) * position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMapa;
          uniform sampler2D uBandas;
          uniform vec3 uSol;
          uniform vec3 uEje;
          uniform vec3 uRadios;
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vRel;
          void main() {
            vec3 n = normalize(vNormal);
            float ndl = dot(n, uSol);
            // Terminador suave: la atmósfera difumina la línea día/noche.
            float luz = smoothstep(-0.06, 0.14, ndl) * (0.18 + 0.82 * max(ndl, 0.0));

            // Sombra de los anillos: desde este punto hacia el sol, ¿se cruza el
            // plano de los anillos dentro de su corona? Si sí, oscurece según la
            // densidad del anillo en ese radio (las bandas se ven en la sombra).
            float denom = dot(uSol, uEje);
            float t = -dot(vRel, uEje) / denom;
            float sombra = 0.0;
            if (t > 0.0) {
              float r = length(vRel + uSol * t);
              float u = (r - uRadios.y) / (uRadios.z - uRadios.y);
              if (u > 0.0 && u < 1.0) sombra = texture2D(uBandas, vec2(u, 0.5)).a;
            }
            luz *= 1.0 - 0.85 * sombra;

            vec3 color = texture2D(uMapa, vUv).rgb * (luz * 1.5 + 0.006);
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      }),
    );
    planeta.rotation.y = 1.9;
    grupo.add(planeta);

    // --- Atmósfera ---
    const atmosfera = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.03, 64, 40),
      new THREE.ShaderMaterial({
        uniforms: { uSol: comunes.uSol },
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vVista;
          void main() {
            vec4 mundo = modelMatrix * vec4(position, 1.0);
            vNormal = normalize(mat3(modelMatrix) * normal);
            vVista = normalize(cameraPosition - mundo.xyz);
            gl_Position = projectionMatrix * viewMatrix * mundo;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uSol;
          varying vec3 vNormal;
          varying vec3 vVista;
          void main() {
            vec3 n = normalize(vNormal);
            float borde = pow(1.0 - max(dot(n, normalize(vVista)), 0.0), 2.6);
            float dia = smoothstep(-0.3, 0.45, dot(n, uSol));
            // Hacia el terminador la luz atraviesa más aire y se enrojece.
            vec3 color = mix(vec3(1.0, 0.45, 0.22), vec3(0.32, 0.6, 1.0), smoothstep(0.0, 0.5, dot(n, uSol)));
            gl_FragColor = vec4(color, borde * dia * 1.15);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    grupo.add(atmosfera);

    // --- Anillos ---
    const geoAnillo = new THREE.RingGeometry(R_INT, R_EXT, 160, 1);
    geoAnillo.rotateX(-Math.PI / 2); // del plano XY al plano ecuatorial XZ
    const anillo = new THREE.Mesh(
      geoAnillo,
      new THREE.ShaderMaterial({
        uniforms: comunes,
        vertexShader: /* glsl */ `
          varying vec3 vRel;
          varying vec3 vVista;
          varying float vRadio;
          void main() {
            vRadio = length(position.xz);
            vec4 mundo = modelMatrix * vec4(position, 1.0);
            vRel = mat3(modelMatrix) * position;
            vVista = normalize(cameraPosition - mundo.xyz);
            gl_Position = projectionMatrix * viewMatrix * mundo;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uBandas;
          uniform vec3 uSol;
          uniform vec3 uEje;
          uniform vec3 uRadios;
          varying vec3 vRel;
          varying vec3 vVista;
          varying float vRadio;
          void main() {
            float u = (vRadio - uRadios.y) / (uRadios.z - uRadios.y);
            vec4 banda = texture2D(uBandas, vec2(u, 0.5));

            // Sombra del planeta sobre los anillos: rayo hacia el sol contra la esfera.
            float b = dot(vRel, uSol);
            float d2 = dot(vRel, vRel) - b * b;
            float R2 = uRadios.x * uRadios.x;
            float sombra = b < 0.0 ? smoothstep(R2 * 0.94, R2 * 1.06, d2) : 1.0;

            // ¿Se mira la cara iluminada o la contraria? Por detrás solo pasa la
            // luz que atraviesa el anillo: más donde es menos denso.
            float caraSol = dot(uEje, uSol);
            float caraVista = dot(uEje, normalize(vVista));
            float iluminada = step(0.0, caraSol * caraVista);
            float luz = mix(0.55 * (1.0 - banda.a * 0.75), 0.45 + 0.75 * abs(caraSol), iluminada);

            // Destello hacia el sol: el hielo dispersa la luz hacia delante.
            float haciaSol = pow(max(dot(-normalize(vVista), uSol), 0.0), 6.0);
            luz += haciaSol * 0.6 * (1.0 - banda.a * 0.5);

            vec3 color = banda.rgb * (luz * sombra * 1.35 + 0.004);
            // Visto muy de canto el anillo se hace más opaco (más material en la línea de visión).
            float alfa = banda.a * mix(1.0, 0.75, abs(caraVista));
            gl_FragColor = vec4(color, alfa);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    anillo.renderOrder = 1; // después de la atmósfera
    grupo.add(anillo);
  }

  // --- Partículas ----------------------------------------------------------

  _crearParticulas(escena) {
    const n = MAX_PARTICULAS;
    // Estado de simulación (arrays planos: sin objetos ni recolección de basura).
    this._pPos = new Float32Array(n * 3);
    this._pVel = new Float32Array(n * 3);
    this._pCol = new Float32Array(n * 3);
    this._pVida = new Float32Array(n);
    this._pVidaMax = new Float32Array(n);
    this._pTam0 = new Float32Array(n);
    this._pTam1 = new Float32Array(n);
    this._pTipo = new Uint8Array(n);
    this._pCursor = 0;

    // Resplandores pendientes de dibujar este frame.
    this._rPos = new Float32Array(MAX_RESPLANDORES * 3);
    this._rCol = new Float32Array(MAX_RESPLANDORES * 3);
    this._rTam = new Float32Array(MAX_RESPLANDORES);
    this._nResplandores = 0;

    // Buffers de dibujo: partículas vivas compactadas + resplandores del frame.
    const total = n + MAX_RESPLANDORES;
    const geo = new THREE.BufferGeometry();
    this._aPos = new THREE.BufferAttribute(new Float32Array(total * 3), 3);
    this._aCol = new THREE.BufferAttribute(new Float32Array(total * 3), 3);
    this._aTam = new THREE.BufferAttribute(new Float32Array(total), 1);
    for (const a of [this._aPos, this._aCol, this._aTam]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this._aPos);
    geo.setAttribute('aColor', this._aCol);
    geo.setAttribute('aTam', this._aTam);
    geo.setDrawRange(0, 0);

    const material = new THREE.ShaderMaterial({
      uniforms: { uAlto: { value: 1000 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aTam; // diámetro en metros
        uniform float uAlto;  // alto del viewport en píxeles
        varying vec3 vColor;
        void main() {
          vColor = aColor;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          // Metros -> píxeles con la perspectiva real de cada ojo.
          float px = aTam * projectionMatrix[1][1] * uAlto * 0.5 / gl_Position.w;
          gl_PointSize = clamp(px, 1.0, 420.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          // Disco con núcleo caliente y halo suave, sin textura.
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = max(0.0, 1.0 - d);
          a = a * a * (0.35 + 0.65 * a);
          gl_FragColor = vec4(vColor * a, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this._puntos = new THREE.Points(geo, material);
    this._puntos.frustumCulled = false;
    this._puntos.renderOrder = 3;
    // El tamaño en píxeles depende del viewport, que en VR es el de cada ojo.
    this._puntos.onBeforeRender = (renderer, _escena, camara) => {
      const alto = camara.viewport ? camara.viewport.w : renderer.getDrawingBufferSize(_tam).y;
      if (material.uniforms.uAlto.value !== alto) {
        material.uniforms.uAlto.value = alto;
        material.uniformsNeedUpdate = true;
      }
    };
    escena.add(this._puntos);
  }

  _emitir(x, y, z, vx, vy, vz, vida, tam0, tam1, tipo, r, g, b) {
    // Búsqueda circular de un hueco libre; si el pool está lleno se descarta.
    for (let intento = 0; intento < 16; intento++) {
      const i = this._pCursor;
      this._pCursor = (i + 1) % MAX_PARTICULAS;
      if (this._pVida[i] > 0) continue;
      const j = i * 3;
      this._pPos[j] = x;
      this._pPos[j + 1] = y;
      this._pPos[j + 2] = z;
      this._pVel[j] = vx;
      this._pVel[j + 1] = vy;
      this._pVel[j + 2] = vz;
      this._pCol[j] = r;
      this._pCol[j + 1] = g;
      this._pCol[j + 2] = b;
      this._pVida[i] = vida;
      this._pVidaMax[i] = vida;
      this._pTam0[i] = tam0;
      this._pTam1[i] = tam1;
      this._pTipo[i] = tipo;
      return;
    }
  }

  /** Chispazo pequeño de un color concreto (impactos de láser). */
  chispas(pos, colorHex, cantidad = 6) {
    _color.set(colorHex);
    for (let i = 0; i < cantidad; i++) {
      _p.randomDirection().multiplyScalar(10 + Math.random() * 26);
      this._emitir(
        pos.x, pos.y, pos.z, _p.x, _p.y, _p.z,
        0.2 + Math.random() * 0.3, 1.1, 0.3, TIPO_TINTE,
        _color.r * 1.6, _color.g * 1.6, _color.b * 1.6,
      );
    }
    // Fogonazo breve en el punto de impacto.
    this._emitir(pos.x, pos.y, pos.z, 0, 0, 0, 0.12, 5, 2, TIPO_TINTE, _color.r, _color.g, _color.b);
  }

  /** Explosión completa: bola de fuego + chispas + fragmentos + destello. `nivel` 0..3. */
  explosion(pos, nivel = 1) {
    const cfg = NIVELES[Math.max(0, Math.min(3, nivel))];
    const R = cfg.radio;

    // Bola de fuego: pocas partículas grandes y lentas que crecen y se enfrían.
    for (let i = 0; i < cfg.fuego; i++) {
      _p.randomDirection().multiplyScalar(R * 0.45 * Math.random());
      _s.randomDirection().multiplyScalar(R * 0.5 * Math.random());
      this._emitir(
        pos.x + _p.x, pos.y + _p.y, pos.z + _p.z, _s.x, _s.y, _s.z,
        cfg.vida * (0.55 + Math.random() * 0.45),
        R * (0.5 + Math.random() * 0.3), R * (1.3 + Math.random() * 0.6),
        TIPO_FUEGO, 1, 1, 1,
      );
    }

    // Chispas: muchas, pequeñas y rápidas.
    for (let i = 0; i < cfg.chispas; i++) {
      _p.randomDirection().multiplyScalar(cfg.rapidez * (0.3 + Math.random() * 0.9));
      const calor = Math.random();
      this._emitir(
        pos.x, pos.y, pos.z, _p.x, _p.y, _p.z,
        cfg.vida * (0.5 + Math.random() * 0.7),
        0.9 + R * 0.05, 0.3, TIPO_TINTE,
        1.6, 0.6 + calor * 0.8, 0.12 + calor * 0.6,
      );
    }

    for (let i = 0; i < cfg.fragmentos; i++) {
      this._lanzarFragmento(pos, cfg.rapidez * 0.6, 0.6 + nivel * 0.7);
    }

    if (cfg.destello > 0) this._lanzarDestello(pos, cfg.destello);
  }

  /** Onda expansiva: un gran destello esférico (ruptura del crucero). */
  onda(pos, radio) {
    this._lanzarDestello(pos, radio);
  }

  /**
   * Halo luminoso de UN frame (hay que pedirlo cada frame mientras deba verse).
   * Da el aspecto de "bloom" a láseres, toberas y generadores casi gratis.
   * @param {THREE.Vector3} pos
   * @param {number} tam diámetro en metros
   */
  resplandor(pos, tam, r, g, b) {
    const n = this._nResplandores;
    if (n >= MAX_RESPLANDORES) return;
    const j = n * 3;
    this._rPos[j] = pos.x;
    this._rPos[j + 1] = pos.y;
    this._rPos[j + 2] = pos.z;
    this._rCol[j] = r;
    this._rCol[j + 1] = g;
    this._rCol[j + 2] = b;
    this._rTam[n] = tam;
    this._nResplandores = n + 1;
  }

  // --- Fragmentos ----------------------------------------------------------

  _crearFragmentos(escena) {
    const n = MAX_FRAGMENTOS;
    this._fPos = new Float32Array(n * 3);
    this._fVel = new Float32Array(n * 3);
    this._fEje = new Float32Array(n * 3);
    this._fAng = new Float32Array(n);
    this._fGiro = new Float32Array(n);
    this._fVida = new Float32Array(n);
    this._fEsc = new Float32Array(n);
    this._fCursor = 0;

    // Planchas irregulares del mismo blindaje que las naves.
    const geo = new THREE.BoxGeometry(1.6, 0.25, 1.1).toNonIndexed();
    const gris = new Float32Array(geo.attributes.position.count * 3).fill(0.4);
    geo.setAttribute('color', new THREE.BufferAttribute(gris, 3));
    this._fragmentos = new THREE.InstancedMesh(geo, materialBlindaje(), n);
    this._fragmentos.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._fragmentos.frustumCulled = false;
    this._fragmentos.count = 0;
    escena.add(this._fragmentos);
  }

  _lanzarFragmento(pos, rapidez, escala) {
    const i = this._fCursor;
    this._fCursor = (i + 1) % MAX_FRAGMENTOS; // si está lleno, recicla el más antiguo
    const j = i * 3;
    _p.randomDirection().multiplyScalar(rapidez * (0.4 + Math.random() * 0.6));
    this._fPos[j] = pos.x;
    this._fPos[j + 1] = pos.y;
    this._fPos[j + 2] = pos.z;
    this._fVel[j] = _p.x;
    this._fVel[j + 1] = _p.y;
    this._fVel[j + 2] = _p.z;
    _eje.randomDirection();
    this._fEje[j] = _eje.x;
    this._fEje[j + 1] = _eje.y;
    this._fEje[j + 2] = _eje.z;
    this._fAng[i] = 0;
    this._fGiro[i] = 2 + Math.random() * 6;
    this._fVida[i] = 1.8 + Math.random() * 2;
    this._fEsc[i] = escala * (0.5 + Math.random());
  }

  // --- Destellos -----------------------------------------------------------

  _crearDestellos(escena) {
    const geo = new THREE.SphereGeometry(1, 16, 10);
    this._destellos = [];
    for (let i = 0; i < MAX_DESTELLOS; i++) {
      // Esfera de luz: brillante en el centro y difuminada hacia el borde
      // (una esfera de opacidad uniforme se vería como un disco plano).
      const malla = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          uniforms: { uOpacidad: { value: 0 } },
          vertexShader: /* glsl */ `
            varying float vCentro;
            void main() {
              vec4 mundo = modelMatrix * vec4(position, 1.0);
              vec3 n = normalize(mat3(modelMatrix) * normal);
              vCentro = max(dot(n, normalize(cameraPosition - mundo.xyz)), 0.0);
              gl_Position = projectionMatrix * viewMatrix * mundo;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform float uOpacidad;
            varying float vCentro;
            void main() {
              float a = vCentro * vCentro * vCentro;
              gl_FragColor = vec4(mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.95, 0.85), a), a * uOpacidad);
            }
          `,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      malla.visible = false;
      escena.add(malla);
      this._destellos.push({ malla, t: 0, dur: 0, radio: 0 });
    }
    this._dCursor = 0;
  }

  _lanzarDestello(pos, radio) {
    const d = this._destellos[this._dCursor];
    this._dCursor = (this._dCursor + 1) % MAX_DESTELLOS;
    d.malla.position.copy(pos);
    d.malla.visible = true;
    d.t = 0;
    d.dur = 0.3 + radio * 0.007;
    d.radio = radio;
  }

  /**
   * Cambia el entorno entre la órbita y la superficie del planeta. En tierra
   * se oculta todo el fondo espacial (el cielo lo pone planeta.js) y la luz
   * de relleno sube: bajo una atmósfera las sombras no son negras.
   * @param {boolean} enPlaneta
   */
  ambiente(enPlaneta) {
    this.fondo.visible = !enPlaneta;
    this._escena.background = enPlaneta ? null : this._cieloEspacio;
    this._luzAmbiente.intensity = enPlaneta ? 2.2 : 0.6;
    this._luzAmbiente.color.set(enPlaneta ? 0xbfd8ff : 0x5a6c96);
    this._luzAmbiente.groundColor.set(enPlaneta ? 0x6f7a55 : 0x0d0d16);
  }

  // --- Ciclo ---------------------------------------------------------------

  reiniciar() {
    this._pVida.fill(0);
    this._fVida.fill(0);
    this._nResplandores = 0;
    for (const d of this._destellos) d.malla.visible = false;
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} posJugador para que el fondo siga al jugador
   */
  actualizar(dt, posJugador) {
    this.fondo.position.copy(posJugador);

    // Partículas: integra y compacta las vivas al inicio del buffer de dibujo.
    const dPos = this._aPos.array;
    const dCol = this._aCol.array;
    const dTam = this._aTam.array;
    let k = 0;
    for (let i = 0; i < MAX_PARTICULAS; i++) {
      if (this._pVida[i] <= 0) continue;
      this._pVida[i] -= dt;
      if (this._pVida[i] <= 0) continue;
      const j = i * 3;
      const freno = 1 - 0.9 * dt; // ligera pérdida de velocidad: explosión más "densa"
      this._pVel[j] *= freno;
      this._pVel[j + 1] *= freno;
      this._pVel[j + 2] *= freno;
      this._pPos[j] += this._pVel[j] * dt;
      this._pPos[j + 1] += this._pVel[j + 1] * dt;
      this._pPos[j + 2] += this._pVel[j + 2] * dt;

      const edad = 1 - this._pVida[i] / this._pVidaMax[i]; // 0 = recién nacida, 1 = muere
      const o = k * 3;
      dPos[o] = this._pPos[j];
      dPos[o + 1] = this._pPos[j + 1];
      dPos[o + 2] = this._pPos[j + 2];

      if (this._pTipo[i] === TIPO_FUEGO) {
        // Rampa de temperatura: blanco -> amarillo -> naranja -> rojo oscuro.
        const apaga = (1 - edad) * (1 - edad);
        const brillo = 0.8 * apaga + 0.1 * (1 - edad);
        dCol[o] = brillo * 1.0;
        dCol[o + 1] = brillo * Math.max(0.08, 0.95 - edad * 1.25);
        dCol[o + 2] = brillo * Math.max(0.02, 0.7 - edad * 2.6);
        dTam[k] = this._pTam0[i] + (this._pTam1[i] - this._pTam0[i]) * Math.sqrt(edad);
      } else {
        const brillo = (1 - edad) * (1 - edad);
        dCol[o] = this._pCol[j] * brillo;
        dCol[o + 1] = this._pCol[j + 1] * brillo;
        dCol[o + 2] = this._pCol[j + 2] * brillo;
        dTam[k] = this._pTam0[i] + (this._pTam1[i] - this._pTam0[i]) * edad;
      }
      k++;
    }

    // Resplandores de este frame, a continuación de las partículas.
    const nr = this._nResplandores;
    if (nr > 0) {
      dPos.set(this._rPos.subarray(0, nr * 3), k * 3);
      dCol.set(this._rCol.subarray(0, nr * 3), k * 3);
      dTam.set(this._rTam.subarray(0, nr), k);
      k += nr;
      this._nResplandores = 0;
    }

    this._puntos.geometry.setDrawRange(0, k);
    if (k > 0) {
      this._aPos.needsUpdate = true;
      this._aCol.needsUpdate = true;
      this._aTam.needsUpdate = true;
    }

    // Fragmentos.
    let n = 0;
    for (let i = 0; i < MAX_FRAGMENTOS; i++) {
      if (this._fVida[i] <= 0) continue;
      this._fVida[i] -= dt;
      if (this._fVida[i] <= 0) continue;
      const j = i * 3;
      this._fPos[j] += this._fVel[j] * dt;
      this._fPos[j + 1] += this._fVel[j + 1] * dt;
      this._fPos[j + 2] += this._fVel[j + 2] * dt;
      this._fAng[i] += this._fGiro[i] * dt;
      _p.set(this._fPos[j], this._fPos[j + 1], this._fPos[j + 2]);
      _eje.set(this._fEje[j], this._fEje[j + 1], this._fEje[j + 2]);
      _q.setFromAxisAngle(_eje, this._fAng[i]);
      // Se encogen al final de su vida en lugar de desaparecer de golpe.
      const e = this._fEsc[i] * Math.min(1, this._fVida[i] * 2);
      _m.compose(_p, _q, _s.set(e, e, e));
      _m.toArray(this._fragmentos.instanceMatrix.array, n * 16);
      n++;
    }
    this._fragmentos.count = n;
    if (n > 0) this._fragmentos.instanceMatrix.needsUpdate = true;

    // Destellos: esfera aditiva que crece y se apaga.
    for (const d of this._destellos) {
      if (!d.malla.visible) continue;
      d.t += dt;
      const f = d.t / d.dur;
      if (f >= 1) {
        d.malla.visible = false;
        continue;
      }
      d.malla.scale.setScalar(d.radio * (0.3 + 0.7 * Math.sqrt(f)));
      d.malla.material.uniforms.uOpacidad.value = 0.9 * (1 - f) * (1 - f);
    }
  }
}
