import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

const textures = new Map();
const models = new Map();
const texLoader = new THREE.TextureLoader();
// The FBX files point at Unity texture files we don't ship; hand the loader a blank pixel.
const BLANK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const modelManager = new THREE.LoadingManager();
modelManager.setURLModifier((url) => (/\.(png|jpe?g|tga|psd)$/i.test(url) ? BLANK : url));
const fbxLoader = new FBXLoader(modelManager);

export function loadTexture(url) {
  if (!textures.has(url)) textures.set(url, texLoader.loadAsync(url));
  return textures.get(url);
}

// Loads one of the Unity project's FBX models and scales it to a given height.
// Returns a fresh clone each call. Resolves to null if the model can't be read,
// so callers can fall back to simple shapes.
export async function loadModel(url) {
  if (!models.has(url)) {
    models.set(
      url,
      fbxLoader.loadAsync(url).catch((error) => {
        console.warn("Model failed to load", url, error);
        return null;
      })
    );
  }
  const model = await models.get(url);
  return model ? model.clone(true) : null;
}

export function fitHeight(object, height) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const s = height / (size.y || 1);
  object.scale.multiplyScalar(s);
  const box2 = new THREE.Box3().setFromObject(object);
  object.position.y -= box2.min.y;
  return object;
}

// Merges every mesh of a model into one geometry per material, so it can be
// drawn many times with an InstancedMesh.
export function flattenModel(object) {
  object.updateMatrixWorld(true);
  const parts = [];
  object.traverse((child) => {
    if (!child.isMesh) return;
    const geo = child.geometry.clone();
    geo.applyMatrix4(child.matrixWorld);
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    if (mats.length === 1 || !geo.groups.length) {
      parts.push({ geometry: geo, material: mats[0] });
    } else {
      for (const group of geo.groups) {
        const sub = geo.clone();
        sub.clearGroups();
        sub.setDrawRange(group.start, group.count);
        parts.push({ geometry: sub, material: mats[group.materialIndex] });
      }
    }
  });
  return parts;
}

// Makes a detailed mesh cheap to draw many times: snaps vertices to a grid of
// `cell` units (vertex clustering), merges the ones that land in the same cell and
// drops triangles that collapse. Gives a faceted low-poly version of the same shape.
// The Unity tree is ~20k triangles; drawn 100+ times per frame that alone was
// ~2 million triangles and made Slime Ski stutter.
export function simplifyGeometry(geometry, cell) {
  const src = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = src.attributes.position;
  const uv = src.attributes.uv;
  const ids = new Map();
  const outPos = [];
  const outUv = [];
  const sums = [];
  const index = [];
  const v = new THREE.Vector3();
  const tri = [0, 0, 0];
  const start = src.drawRange.start;
  const end = Math.min(pos.count, start + (Number.isFinite(src.drawRange.count) ? src.drawRange.count : pos.count));
  for (let i = start; i + 2 < end; i += 3) {
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, i + k);
      const key = `${Math.round(v.x / cell)},${Math.round(v.y / cell)},${Math.round(v.z / cell)}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = sums.length;
        ids.set(key, id);
        sums.push({ x: 0, y: 0, z: 0, u: 0, w: 0, n: 0 });
      }
      const s = sums[id];
      s.x += v.x;
      s.y += v.y;
      s.z += v.z;
      if (uv) {
        s.u += uv.getX(i + k);
        s.w += uv.getY(i + k);
      }
      s.n++;
      tri[k] = id;
    }
    if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) index.push(tri[0], tri[1], tri[2]);
  }
  for (const s of sums) {
    outPos.push(s.x / s.n, s.y / s.n, s.z / s.n);
    outUv.push(s.u / s.n, s.w / s.n);
  }
  let out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(outPos, 3));
  if (uv) out.setAttribute("uv", new THREE.Float32BufferAttribute(outUv, 2));
  out.setIndex(index);
  out = out.toNonIndexed(); // flat normals per face, matches the flatShading look
  out.computeVertexNormals();
  return out;
}
