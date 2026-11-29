// ---------------------------------------------------------------------------
// geom.js — Utilidades de geometría procedural.
// La idea clave de rendimiento: cada nave se construye con muchas primitivas
// pero se FUSIONA en una sola geometría con colores por vértice, de modo que
// se dibuja con un único material y una única draw call.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _color = new THREE.Color();
const _obj = new THREE.Object3D();
const _euler = new THREE.Euler();
const _mat = new THREE.Matrix4();

/** Pinta toda la geometría de un color (atributo `color` por vértice). */
export function colorear(geo, color) {
  _color.set(color);
  const n = geo.attributes.position.count;
  const datos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    datos[i * 3] = _color.r;
    datos[i * 3 + 1] = _color.g;
    datos[i * 3 + 2] = _color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(datos, 3));
  return geo;
}

/** Aplica rotación + traslación + color a una geometría recién creada. */
function colocar(geo, x, y, z, color, rx = 0, ry = 0, rz = 0) {
  if (rx || ry || rz) {
    _mat.makeRotationFromEuler(_euler.set(rx, ry, rz));
    geo.applyMatrix4(_mat);
  }
  geo.translate(x, y, z);
  return colorear(geo, color);
}

export function caja(w, h, d, x, y, z, color, rx = 0, ry = 0, rz = 0) {
  return colocar(new THREE.BoxGeometry(w, h, d), x, y, z, color, rx, ry, rz);
}

/** Cilindro con eje Y por defecto (usa rx = PI/2 para alinearlo con Z). */
export function cilindro(rArriba, rAbajo, alto, lados, x, y, z, color, rx = 0, ry = 0, rz = 0) {
  return colocar(
    new THREE.CylinderGeometry(rArriba, rAbajo, alto, lados),
    x, y, z, color, rx, ry, rz,
  );
}

export function esfera(radio, segW, segH, x, y, z, color) {
  return colocar(new THREE.SphereGeometry(radio, segW, segH), x, y, z, color);
}

/** Viga de sección cuadrada entre dos puntos [x,y,z] (para marcos de cabina). */
export function viga(a, b, grosor, color) {
  const pa = new THREE.Vector3(...a);
  const pb = new THREE.Vector3(...b);
  const geo = new THREE.BoxGeometry(grosor, grosor, pa.distanceTo(pb));
  _obj.position.copy(pa).add(pb).multiplyScalar(0.5);
  _obj.lookAt(pb);
  _obj.updateMatrix();
  geo.applyMatrix4(_obj.matrix);
  return colorear(geo, color);
}

/**
 * Prisma de planta poligonal: extruye en vertical un contorno dibujado en
 * planta (coordenadas [x, z]). Sirve para proas afiladas y piezas en cuña
 * que con cajas quedarían escalonadas.
 * @param {number[][]} puntos contorno en planta, en sentido antihorario visto desde arriba
 * @param {number} alto espesor vertical
 * @param {number} y altura del centro
 */
export function extruir(puntos, alto, y, color) {
  const forma = new THREE.Shape(puntos.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(forma, { depth: alto, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2); // el plano del contorno pasa a ser XZ y la extrusión sube por Y
  geo.translate(0, y - alto / 2, 0);
  return colorear(geo, color);
}

/**
 * Sustituye las UV por una proyección "de caja" en metros: cada cara se
 * proyecta sobre el plano al que más se parece. Así la textura del blindaje
 * tiene la misma escala en todas las piezas, sea cual sea su tamaño.
 * @param {THREE.BufferGeometry} geo geometría NO indexada (normales por cara)
 * @param {number} metros lado en metros que cubre una repetición de la textura
 */
export function uvMundo(geo, metros) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else if (ay >= az) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv[i * 2] = u / metros;
    uv[i * 2 + 1] = v / metros;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/**
 * Fusiona una lista de geometrías coloreadas en una sola y libera las originales.
 * @param {THREE.BufferGeometry[]} lista
 * @param {number} [tesela] si se indica, genera UV de caja con esa escala en metros
 */
export function fusionar(lista, tesela = 0) {
  const planas = lista.map((g) => (g.index ? g.toNonIndexed() : g));
  const resultado = mergeGeometries(planas, false);
  lista.forEach((g) => g.dispose());
  planas.forEach((g) => g.dispose());
  if (tesela > 0) uvMundo(resultado, tesela);
  resultado.computeBoundingSphere();
  return resultado;
}
