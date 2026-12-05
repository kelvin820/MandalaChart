import * as T from "three";
import { buildStage } from "../domain.ts";

export const woods = ["", "赤松", "", "橡樹", "", "櫻樹", "", ""];

const grove = [
  [0x416d4a, 0x9a5735, "spire"],
  [0x416d4a, 0x9a5735, "spire"],
  [0xb95536, 0x994731, "round"],
  [0x597f43, 0x72523d, "broad"],
  [0x3e7771, 0xa07952, "spire"],
  [0xce8299, 0x854756, "broad"],
  [0xc9a852, 0xae8050, "broad"],
  [0xa36b47, 0x985643, "spire"],
];
export const workshops = [
  ["天然瓦斯站", "天然瓦斯", "罐"],
  ["赤松林場", "赤松柴", "根"],
  ["黑岩煤礦", "煤塊", "塊"],
  ["橡樹農場", "秸稈捆", "捆"],
  ["陸地油田", "燃油", "桶"],
  ["櫻樹園", "修枝柴", "根"],
  ["陸地油田・直立井", "原油", "桶"],
  ["海上鑽油平台", "原油", "桶"],
];
const coreEdge = 1.67;
const bridgeSpan = 0.92;
const innerEdge = coreEdge + bridgeSpan;
const islandDepths = [2.85, 3.12, 3.42, 3.05, 3.25, 2.68, 2.95, 3.08];
const bridgeStyles = [
  [0xa87348, 0x674532, 0.62, "wood"],
  [0xd9c09d, 0x766956, 0.65, "rope"],
  [0x737787, 0xc08c54, 0.69, "rail"],
  [0xc3af80, 0x8b795f, 0.72, "stone"],
  [0x647b78, 0xe0ad55, 0.7, "truss"],
  [0xb46b6a, 0xf0baa9, 0.64, "arch"],
  [0xb88c54, 0x84663d, 0.67, "covered"],
  [0x526b87, 0xe7b55d, 0.74, "pier"],
];
const uniforms = [
  0xd88a58, 0x819fc2, 0x8c9d68, 0xc98eaa, 0xd9b66a, 0x69a29f, 0xa58dc0,
  0xce786d,
];
const tau = Math.PI * 2;
/** Roof tiles for finished buildings, one colour family per pillar. */
const roofColors = [0xc4553d, 0x4672a8, 0x5d8c47, 0xbd6383, 0xd39a3c, 0x3f8f8a, 0x7d62ab, 0xc9684b];
const vec = (x, y, z) => new T.Vector3(x, y, z);
const polar = (r, a, y = 0) => vec(r * Math.cos(a), y, r * Math.sin(a));
const box = new T.BoxGeometry();
const rock = new T.DodecahedronGeometry(1, 0);
const sphere = new T.SphereGeometry(1, 10, 8);
const cone = new T.ConeGeometry(1, 1, 7);
const cylinder = new T.CylinderGeometry(1, 1, 1, 8);
const palette = new Map();
/** A softer, irregular mountain: a subdivided ball with fixed pseudo-random dents, flat shaded. */
const ridge = (() => {
  const geometry = new T.IcosahedronGeometry(1, 1);
  const position = geometry.getAttribute("position");
  const seen = new Map();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    if (!seen.has(key)) {
      const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
      seen.set(key, 0.84 + (n - Math.floor(n)) * 0.3);
    }
    const s = seen.get(key);
    // Flatten the underside so mountains sit on the sea instead of floating.
    position.setXYZ(i, x * s, Math.max(y * s, -0.25), z * s);
  }
  geometry.computeVertexNormals();
  return geometry;
})();
const resources = new Set([box, rock, sphere, cone, cylinder, ridge]);
function paint(color, lit = false) {
  const key = color + (lit ? ":lit" : "");
  if (!palette.has(key)) {
    const material = lit
      ? new T.MeshBasicMaterial({ color, toneMapped: false })
      : new T.MeshStandardMaterial({
          color,
          roughness: 0.87,
          flatShading: true,
        });
    palette.set(key, material);
    resources.add(material);
  }
  return palette.get(key);
}
export const islandResources = resources;

/** Scaffolding: four corner poles and two rings of rails, one mesh, 1 unit tall. */
const scaffold = (() => {
  const parts = [];
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const pole = new T.BoxGeometry(0.014, 1, 0.014);
    pole.translate(x * 0.13, 0.5, z * 0.13);
    parts.push(pole);
  }
  for (const y of [0.42, 0.84]) {
    for (const [x, z, w, d] of [[0, -0.13, 0.27, 0.012], [0, 0.13, 0.27, 0.012], [-0.13, 0, 0.012, 0.27], [0.13, 0, 0.012, 0.27]]) {
      const rail = new T.BoxGeometry(w, 0.012, d);
      rail.translate(x, y, z);
      parts.push(rail);
    }
  }
  const merged = new T.BufferGeometry();
  const positions = [];
  const normals = [];
  for (const part of parts) {
    const geometry = part.toNonIndexed();
    positions.push(...geometry.getAttribute("position").array);
    normals.push(...geometry.getAttribute("normal").array);
    geometry.dispose();
    part.dispose();
  }
  merged.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  return merged;
})();
const pyramid = new T.ConeGeometry(1, 1, 4);
pyramid.rotateY(Math.PI / 4);
resources.add(scaffold);
resources.add(pyramid);

/**
 * The building for one action. It grows with accumulated progress:
 * stage 1 a staked plot with a lumber pile, 2 low walls in scaffolding,
 * 3 tall walls with a bare roof frame, 4 finished: plastered walls, a roof in
 * the pillar's colour, a lit window and a smoking chimney.
 * A neglected pillar turns grey but nothing is ever taken down.
 */
function building(parent, point, roofColor = 0xb5523b) {
  const site = new T.Group();
  site.position.copy(point);
  parent.add(site);
  const footing = mesh(site, box, 0x8c8172, vec(0, 0.05, 0), [0.26, 0.04, 0.26]);
  const lumber = mesh(site, box, 0xa9784c, vec(0.16, 0.09, 0.1), [0.14, 0.045, 0.06]);
  lumber.rotation.y = 0.5;
  const body = mesh(site, box, 0xc9a77a, vec(0, 0.1, 0), [0.2, 1, 0.2], true);
  const frame = mesh(site, scaffold, 0x8a6a48, vec(0, 0.07, 0), [1, 1, 1]);
  const roof = mesh(site, pyramid, roofColor, vec(0, 0, 0), [0.2, 0.18, 0.2], true);
  const chimney = mesh(site, box, 0x6d6460, vec(0.05, 0, -0.05), [0.04, 0.11, 0.04], true);
  const door = mesh(site, box, 0x4a3328, vec(0, 0.12, 0.101), [0.06, 0.1, 0.006]);
  const glow = mesh(site, box, paint(0xffcb77, true), vec(0, 0, 0), [0.07, 0.08, 0.21]);
  const smokeFrom = vec(0, 0, 0);
  const build = {
    site,
    stage: -1,
    smoking: false,
    /** World position of the chimney top, for the smoke. */
    smokePoint() {
      return chimney.getWorldPosition(smokeFrom).setY(smokeFrom.y + 0.06);
    },
    set(stage, neglected, dark = false) {
      const height = [0, 0, 0.16, 0.36, 0.5][stage];
      const done = stage >= 4;
      footing.visible = stage >= 1;
      lumber.visible = stage >= 1 && stage <= 3;
      body.visible = height > 0;
      body.scale.y = height || 1;
      body.position.y = 0.07 + height / 2;
      body.material = paint(neglected ? 0x7c776f : [0, 0, 0x9a7a5a, 0xb8946a, 0xeadbbd][stage] || 0x9a7a5a);
      frame.visible = stage === 2 || stage === 3;
      frame.scale.y = height + 0.1;
      roof.visible = stage >= 3;
      roof.position.y = 0.07 + height + 0.09;
      roof.material = paint(neglected ? 0x6b6460 : done ? roofColor : 0x9a7a5a);
      roof.scale.set(done ? 0.205 : 0.17, done ? 0.18 : 0.12, done ? 0.205 : 0.17);
      chimney.visible = done;
      chimney.position.y = 0.07 + height + 0.08;
      door.visible = done;
      door.position.y = 0.07 + 0.055;
      glow.visible = done && !neglected && !dark;
      glow.position.y = 0.07 + height * 0.62;
      build.smoking = done && !neglected && !dark;
      build.stage = stage;
    },
  };
  return build;
}

/** Chimney smoke for every finished building, drawn as one set of soft points. */
function chimneySmoke(root) {
  const PUFFS = 4;
  const MAX = 64 * PUFFS;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d");
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,0.9)");
  gradient.addColorStop(0.5, "rgba(255,255,255,0.35)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const map = new T.CanvasTexture(canvas);
  const positions = new Float32Array(MAX * 3);
  const colors = new Float32Array(MAX * 4);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.BufferAttribute(colors, 4));
  geometry.setDrawRange(0, 0);
  const material = new T.PointsMaterial({
    size: 0.16,
    map,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  const points = new T.Points(geometry, material);
  points.frustumCulled = false;
  root.add(points);
  const tint = new T.Color(0xe8e2d8);
  return {
    setTime(time) {
      tint.setHex(time === "night" ? 0x8a93a8 : time === "dusk" ? 0xd9b9b0 : 0xe8e2d8);
    },
    tick(time, sources) {
      let n = 0;
      sources.forEach((source, k) => {
        const from = source.smokePoint();
        for (let p = 0; p < PUFFS && n < MAX; p++, n++) {
          const age = (time * 0.32 + k * 0.137 + p / PUFFS) % 1;
          positions[n * 3] = from.x + Math.sin(age * 3 + k) * 0.05 + age * 0.12;
          positions[n * 3 + 1] = from.y + age * 0.55;
          positions[n * 3 + 2] = from.z + Math.cos(age * 2.4 + k) * 0.04;
          colors.set([tint.r, tint.g, tint.b, Math.sin(Math.PI * age) * 0.55], n * 4);
        }
      });
      geometry.setDrawRange(0, n);
      geometry.getAttribute("position").needsUpdate = true;
      geometry.getAttribute("color").needsUpdate = true;
    },
    dispose() {
      map.dispose();
    },
  };
}
/** Weeds on a pillar nobody has touched for two weeks; they go away with the next check-in. */
function overgrowth(parent, index) {
  const group = new T.Group();
  parent.add(group);
  for (let k = 0; k < 11; k++) {
    const r = 0.35 + ((k * 37 + index * 11) % 70) / 100;
    const a = k * 0.93 + index;
    mesh(group, cone, k % 3 ? 0x3f5a35 : 0x55643a, polar(r, a, 0.07), [0.05, 0.14 + (k % 4) * 0.03, 0.05]);
  }
  group.visible = false;
  return group;
}
function mesh(parent, geometry, color, point, scale, shadow = false) {
  const item = new T.Mesh(
    geometry,
    typeof color === "number" ? paint(color) : color,
  );
  item.position.copy(point);
  item.scale.set(...scale);
  item.castShadow = shadow;
  item.receiveShadow = true;
  parent.add(item);
  return item;
}

function log(parent, point, color, size = 1) {
  const piece = new T.Group();
  piece.position.copy(point);
  parent.add(piece);
  const body = mesh(
    piece,
    cylinder,
    color,
    vec(0, 0, 0),
    [0.085, 0.46, 0.085].map((n) => n * size),
  );
  body.rotation.z = Math.PI / 2;
  for (const side of [-1, 1]) {
    const cut = mesh(
      piece,
      cylinder,
      0xe3b982,
      vec(side * size * 0.232, 0, 0),
      [0.07 * size, 0.013, 0.07 * size],
    );
    cut.rotation.z = Math.PI / 2;
  }
  return piece;
}

/** Trees made while this is a list sway in the wind; set only while an island world is being built. */
let swaying = null;
function tree(parent, point, kind, scale, variation = 2) {
  const [baseLeaf, bark, form] = grove[kind];
  const leaf = new T.Color(baseLeaf)
    .multiplyScalar(0.78 + (variation % 5) * 0.115)
    .getHex();
  const group = new T.Group();
  group.position.copy(point);
  group.scale.setScalar(scale);
  group.userData.sway = point.x * 2.7 + point.z * 1.9;
  swaying?.push(group);
  parent.add(group);
  mesh(group, cylinder, bark, vec(0, 0.37, 0), [0.085, 0.74, 0.085], true);
  if (form === "spire") {
    for (let i = 0; i < 3; i++) {
      const width = 0.39 - i * 0.085;
      mesh(
        group,
        cone,
        leaf,
        vec(0, 0.65 + i * 0.24, 0),
        [width, 0.6, width],
        true,
      );
    }
  } else {
    mesh(group, rock, leaf, vec(0, 0.89, 0), [0.36, 0.41, 0.35], true);
    const spread = form === "broad" ? 0.29 : 0.17;
    for (const side of [-1, 1]) {
      mesh(
        group,
        rock,
        leaf,
        vec(side * spread, 0.75, 0.09),
        [0.27, 0.26, 0.25],
      );
    }
  }
}

const shorePalettes = [
  [0x97a7a8, 0x577e8a, 0xdacfb1],
  [0xcbb596, 0x8c6851, 0xe3d2ad],
  [0x9a939d, 0x5b5369, 0xd9a853],
  [0xc5ab83, 0xa4664b, 0xe0cb9c],
  [0xb4ae9d, 0x597570, 0xe1b85f],
  [0xd8b3aa, 0xa46a79, 0xf0d9bf],
  [0xb3a5a0, 0x9c654f, 0xdcc29f],
  [0x99abb6, 0x4d697e, 0xe3ad55],
];

function naturalSurface(parent, depth, color, index) {
  const soil = [
    0x9d9275, 0xa98c63, 0x554b5b, 0xaa8758, 0x947456, 0xaa8877, 0x8e7353,
    0x73878f,
  ][index];
  const positions = [];
  const colors = [];
  const ground = new T.Color(color);
  const dirt = new T.Color(soil);
  const triangle = (...points) => {
    for (const [x, z, tint] of points) {
      positions.push(x, 0.004, z);
      colors.push(tint.r, tint.g, tint.b);
    }
  };
  const sections = [
    [-depth / 2 + 0.015, 0.34, 0],
    [-depth * 0.31, 0.37, -0.08],
    [-depth * 0.11, 0.31, 0.06],
    [depth * 0.12, 0.32, 0.1],
    [depth * 0.28, 0.29, -0.08],
    [depth / 2 - 0.04, 0.35, 0],
  ];
  for (let j = 1; j < sections.length; j++) {
    const [x, w, z] = sections[j - 1];
    const [next, width, center] = sections[j];
    const a = [x, z, dirt];
    const b = [next, center, dirt];
    for (const side of [-1, 1]) {
      const c = [x, z + w * side, ground];
      const d = [next, center + width * side, ground];
      if (side > 0) {
        triangle(a, c, b);
        triangle(b, c, d);
      } else {
        triangle(a, b, c);
        triangle(b, d, c);
      }
    }
  }
  // Irregular patches of bedrock, leaf litter and moss follow the work zones.
  const shades = woods[index]
    ? [0x73875c, 0xaa8e6e, index === 5 ? 0xc09a8c : 0x747b4b]
    : [0x887c70, index === 2 ? 0x453e48 : 0xa48e70, 0x7a8172];
  for (const [j, x, z, sx, sz] of [
    [0, -0.55, -0.64, 0.52, 0.25],
    [1, 0.42, 0.66, 0.87, 0.43],
    [2, 0.51, -0.67, 0.69, 0.42],
  ]) {
    const tint = ground.clone().lerp(new T.Color(shades[j]), 0.83);
    const edge = (k) => {
      const a = (k * tau) / 9;
      const r = 0.75 + ((k * 7 + j * 3 + index) % 5) * 0.065;
      return [x + sx * r * Math.cos(a), z + sz * r * Math.sin(a), ground];
    };
    for (let k = 0; k < 9; k++)
      triangle([x, z, tint], edge((k + 1) % 9), edge(k));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  mesh(
    parent,
    geometry,
    new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.87,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    vec(0, 0, 0),
    [1, 1, 1],
  );
}

const fenceStyles = [
  "panel",
  "rail",
  "masonry",
  "rail",
  "barrier",
  "picket",
  "barrier",
  "panel",
];

function fenceRun(parent, length, index) {
  if (length < 0.1) return;
  const [stone, wall, accent] = shorePalettes[index];
  const style = fenceStyles[index];
  const timber = index === 1 ? 0x684531 : 0x806049;
  const put = (color, x, y, width, height, thickness) =>
    mesh(parent, box, color, vec(x, y, 0), [width, height, thickness]);
  const bays = Math.max(
    1,
    Math.round(length / (style === "picket" ? 0.19 : 0.37)),
  );
  const pitch = length / bays;
  if (style === "rail") {
    for (const y of [0.095, 0.202]) put(timber, 0, y, length, 0.039, 0.039);
    for (let j = 0; j <= bays; j++)
      put(
        index === 1 ? 0xa4724d : 0xb18d62,
        j * pitch - length / 2,
        0.133,
        0.068,
        0.266,
        0.066,
      );
  } else if (style === "picket") {
    for (const y of [0.075, 0.158]) put(wall, 0, y, length, 0.034, 0.037);
    for (let j = 0; j <= bays; j++) {
      const x = j * pitch - length / 2;
      const color = j % 3 === 0 ? wall : accent;
      put(color, x, 0.112, 0.056, 0.224, 0.054);
      mesh(parent, cone, color, vec(x, 0.245, 0), [0.043, 0.067, 0.043]);
    }
  } else if (style === "masonry") {
    for (let j = 0; j < bays; j++) {
      const x = (j + 0.5) * pitch - length / 2;
      put(j % 2 ? 0x716571 : 0x5e5560, x, 0.072, pitch - 0.018, 0.144, 0.115);
      put(stone, x, 0.157, pitch - 0.012, 0.044, 0.136);
    }
    for (let j = 0; j <= bays; j += 2) {
      const x = j * pitch - length / 2;
      put(0x655961, x, 0.115, 0.105, 0.23, 0.144);
      put(accent, x, 0.238, 0.116, 0.025, 0.151);
    }
  } else {
    const hazard = style === "barrier";
    const panels = hazard
      ? [0xd4b578, 0xa05239, 0xd8c5a8]
      : [stone, 0x789ba4, stone];
    for (let j = 0; j < bays; j++) {
      const x = (j + 0.5) * pitch - length / 2;
      put(panels[j % panels.length], x, 0.102, pitch - 0.026, 0.159, 0.07);
      if (hazard && j % 3 === 1)
        mesh(
          parent,
          sphere,
          paint(0xffd287, true),
          vec(x, 0.12, 0.043),
          [0.032, 0.032, 0.021],
        );
    }
    for (const y of [0.027, 0.194])
      put(hazard ? 0x665441 : wall, 0, y, length, 0.033, 0.083);
    for (let j = 0; j <= bays; j++)
      put(wall, j * pitch - length / 2, 0.116, 0.052, 0.232, 0.093);
  }
}

function perimeterFences(parent, shoreline, index) {
  const posts = new T.Group();
  for (let j = 0; j < shoreline.length; j++) {
    const from = shoreline[j].clone().multiplyScalar(0.976);
    const to = shoreline[(j + 1) % shoreline.length]
      .clone()
      .multiplyScalar(0.976);
    const delta = to.clone().sub(from);
    const run = (start, end) => {
      if (end <= start) return;
      const a = from.clone().addScaledVector(delta, start);
      const b = from.clone().addScaledVector(delta, end);
      const segment = new T.Group();
      segment.position.set((a.x + b.x) / 2, 0, (a.y + b.y) / 2);
      segment.rotation.y = -Math.atan2(delta.y, delta.x);
      posts.add(segment);
      fenceRun(segment, a.distanceTo(b), index);
    };
    // Leave full-width access for both the bridge and the waterfront steps.
    if (from.y * to.y < 0) {
      const opening = from.x < 0 ? 0.46 : 0.45;
      const cuts = [-opening, opening]
        .map((z) => (z - from.y) / delta.y)
        .sort((a, b) => a - b);
      run(0, Math.max(0, cuts[0]));
      run(Math.min(1, cuts[1]), 1);
    } else run(0, 1);
  }
  batchScenery(parent, posts);
}

// Keep static details in a few draw calls per island, separate from the couriers.
function batchScenery(parent, details) {
  details.updateMatrixWorld(true);
  const groups = new Map();
  details.traverse((item) => {
    if (!item.isMesh) return;
    const key =
      item.geometry.id + ":" + item.material.id + ":" + item.castShadow;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  for (const group of groups.values()) {
    const first = group[0];
    const instances = new T.InstancedMesh(
      first.geometry,
      first.material,
      group.length,
    );
    instances.castShadow = first.castShadow;
    instances.receiveShadow = first.receiveShadow;
    group.forEach((item, i) => instances.setMatrixAt(i, item.matrixWorld));
    parent.add(instances);
  }
}
function decorateWalls(parent, points, index) {
  const [stone, wall, accent] = shorePalettes[index];
  const details = new T.Group();
  for (let i = 0; i < points.length; i++) {
    const from = points[i];
    const to = points[(i + 1) % points.length];
    const length = from.distanceTo(to);
    const edge = new T.Group();
    edge.position.set((from.x + to.x) / 2, 0, (from.y + to.y) / 2);
    edge.rotation.y = -Math.atan2(to.y - from.y, to.x - from.x);
    details.add(edge);
    mesh(edge, box, wall, vec(0, -0.175, 0), [length, 0.29, 0.055]);
    mesh(edge, box, stone, vec(0, -0.04, 0), [length, 0.07, 0.095]);
    mesh(edge, box, wall, vec(0, -0.304, 0), [length, 0.055, 0.083]);
    const panels = Math.max(1, Math.floor(length / 0.23));
    for (let j = 0; j < panels; j++) {
      const x = ((j + 0.5) / panels - 0.5) * length;
      mesh(edge, box, j % 3 === 1 ? accent : wall, vec(x, -0.16, 0), [
        (length / panels) * 0.68,
        0.13,
        0.077,
      ]);
    }
  }
  batchScenery(parent, details);
}

function waterfrontDeck(parent, edge, index) {
  const [stone, wall, accent] = shorePalettes[index];
  const deck = new T.Group();
  deck.position.x = edge;
  parent.add(deck);
  const width = index % 2 ? 1.24 : 1.05;
  const length = index === 7 ? 1.37 : 1.02 + (index % 3) * 0.15;
  for (let step = 0; step < 4; step++) {
    mesh(
      deck,
      box,
      step % 2 ? accent : stone,
      vec(0.11 + step * 0.14, -0.07 - step * 0.14, 0),
      [0.16, 0.13, width * 0.62],
    );
  }
  const middle = 0.54 + length / 2;
  mesh(deck, box, wall, vec(middle, -0.59, 0), [length, 0.17, width]);
  for (let i = 0; i < 9; i++) {
    mesh(
      deck,
      box,
      i % 3 ? stone : accent,
      vec(0.54 + ((i + 0.5) * length) / 9, -0.496, 0),
      [length / 9 - 0.014, 0.032, width * 0.98],
    );
  }
  for (const side of [-1, 1]) {
    const z = side * width * 0.47;
    mesh(deck, box, wall, vec(middle, -0.28, z), [length, 0.039, 0.042]);
    for (const x of [0.61, middle, 0.48 + length]) {
      mesh(deck, box, wall, vec(x, -0.39, z), [0.046, 0.23, 0.047]);
    }
    mesh(
      deck,
      cylinder,
      wall,
      vec(0.39 + length, -0.88, z),
      [0.055, 0.72, 0.055],
    );
  }
  if (woods[index]) {
    mesh(deck, box, wall, vec(0.49 + length, -0.415, 0), [0.17, 0.14, 0.43]);
    for (const z of [-0.12, 0.12])
      mesh(
        deck,
        rock,
        0x75966c,
        vec(0.49 + length, -0.31, z),
        [0.11, 0.12, 0.1],
      );
  } else {
    for (const z of [-0.27, 0.27])
      mesh(
        deck,
        sphere,
        paint(accent, true),
        vec(0.52 + length, -0.37, z),
        [0.042, 0.046, 0.042],
      );
  }
}

function outerIsland(parent, depth, color, index) {
  const inside = innerEdge * Math.tan(Math.PI / 8) - 0.13;
  const outside = (innerEdge + depth) * Math.tan(Math.PI / 8) - 0.16;
  const bevel = index === 7 ? 0.08 : 0.24 + (index % 3) * 0.12;
  const outline = new T.Shape();
  outline.moveTo(-depth / 2, -inside);
  outline.lineTo(depth / 2 - bevel, -outside + 0.17);
  outline.lineTo(depth / 2, -outside + bevel);
  outline.lineTo(depth / 2 + (index === 2 ? 0.27 : 0), outside - bevel);
  outline.lineTo(depth / 2 - bevel, outside - 0.17);
  outline.lineTo(-depth / 2, inside);
  outline.closePath();
  const geometry = new T.ExtrudeGeometry(outline, {
    depth: 0.31,
    bevelEnabled: false,
  });
  geometry.rotateX(-Math.PI / 2).translate(0, -0.31, 0);
  mesh(parent, geometry, color, vec(0, 0, 0), [1, 1, 1], true);
  const shoreline = outline
    .getPoints()
    .slice(0, -1)
    .map((point) => new T.Vector2(point.x, -point.y));
  naturalSurface(parent, depth, color, index);
  decorateWalls(parent, shoreline, index);
  perimeterFences(parent, shoreline, index);
  waterfrontDeck(parent, depth / 2 + (index === 2 ? 0.13 : 0), index);
  if (index !== 7)
    mesh(parent, rock, 0x424554, vec(0.38, -0.48, 0), [
      depth * 0.43,
      0.39,
      outside * 0.76,
    ]);
}

function makeSleeper() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.font = "bold 40px sans-serif";
  ctx.textAlign = "center";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#192844";
  ctx.fillStyle = "#e6f4ff";
  ctx.strokeText("zzz", 64, 48);
  ctx.fillText("zzz", 64, 48);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return new T.SpriteMaterial({
    map: texture,
    depthWrite: false,
    toneMapped: false,
  });
}

function courier(color, index) {
  const root = new T.Group();
  const pose = new T.Group();
  root.add(pose);
  const upper = new T.Group();
  pose.add(upper);
  mesh(upper, sphere, color, vec(0, 0.27, 0), [0.143, 0.19, 0.11], true);
  mesh(
    upper,
    sphere,
    0xf1c39a,
    vec(0, 0.53, 0.028),
    [0.153, 0.15, 0.135],
    true,
  );
  mesh(upper, sphere, 0x4b3731, vec(0, 0.632, 0.005), [0.159, 0.078, 0.14]);
  const mining = index === 2;
  const oil = [0, 4, 6, 7].includes(index);
  const helmet = mining ? 0xeeb32e : oil ? 0xf4f0dc : 0x9b4b3f;
  mesh(upper, sphere, helmet, vec(0, 0.657, 0), [0.168, 0.104, 0.154]);
  mesh(upper, box, helmet, vec(0, 0.633, 0.115), [0.27, 0.025, 0.16]);
  if (mining)
    mesh(
      upper,
      sphere,
      paint(0xfff1a4, true),
      vec(0, 0.663, 0.155),
      [0.043, 0.035, 0.026],
    );
  if (oil) {
    for (const y of [0.25, 0.32])
      mesh(upper, box, 0xf3ce66, vec(0, y, 0.097), [0.22, 0.024, 0.035]);
  } else if (!mining) {
    for (const x of [-0.064, 0.064])
      mesh(upper, box, 0x574334, vec(x, 0.31, 0.099), [0.031, 0.18, 0.033]);
  }
  const arms = [],
    legs = [];
  for (const side of [-1, 1]) {
    mesh(
      upper,
      sphere,
      0x382d36,
      vec(side * 0.054, 0.535, 0.151),
      [0.016, 0.021, 0.01],
    );
    const arm = new T.Group();
    arm.position.set(side * 0.143, 0.38, 0.015);
    upper.add(arm);
    mesh(arm, sphere, color, vec(0, -0.075, 0), [0.046, 0.1, 0.046]);
    mesh(arm, sphere, 0xf1c39a, vec(0, -0.16, 0), [0.042, 0.044, 0.041]);
    arms.push(arm);
    const leg = new T.Group();
    leg.position.set(side * 0.067, 0.145, 0);
    pose.add(leg);
    mesh(leg, box, 0x38374a, vec(0, -0.075, 0.027), [0.084, 0.15, 0.127]);
    legs.push(leg);
  }
  return { root, pose, upper, arms, legs };
}

function bridge(parent, from, to, index) {
  const [deck, trim, breadth, style] = bridgeStyles[index];
  const length = from.distanceTo(to);
  const group = new T.Group();
  group.position.copy(from).lerp(to, 0.5);
  group.rotation.y = -Math.atan2(to.z - from.z, to.x - from.x);
  parent.add(group);
  mesh(group, box, deck, vec(0, -0.06, 0), [length, 0.11, breadth], true);
  const count = Math.ceil(length / 0.12);
  for (let i = 0; i < count; i++) {
    mesh(
      group,
      box,
      i % 2 ? deck : new T.Color(deck).multiplyScalar(0.91).getHex(),
      vec(((i + 0.5) * length) / count - length / 2, -0.009, 0),
      [length / count - 0.011, 0.032, breadth * 0.97],
    );
  }
  for (const side of [-1, 1]) {
    const z = side * breadth * 0.47;
    const railY = style === "rail" ? 0.022 : style === "stone" ? 0.13 : 0.24;
    mesh(group, box, trim, vec(0, railY, z), [
      length,
      style === "stone" ? 0.19 : 0.035,
      0.048,
    ]);
    if (style === "rail") continue;
    for (const x of [-length * 0.44, 0, length * 0.44]) {
      const height =
        style === "pier" ? 0.36 : style === "covered" ? 0.65 : 0.31;
      mesh(group, box, trim, vec(x, height / 2, z), [0.05, height, 0.05]);
      if (style === "pier")
        mesh(
          group,
          sphere,
          paint(0xffd487, true),
          vec(x, height, z),
          [0.052, 0.052, 0.052],
        );
      if (style === "truss")
        mesh(
          group,
          box,
          trim,
          vec(x, 0.13, z),
          [0.036, 0.32, 0.036],
        ).rotation.z = 0.63;
    }
    if (style === "rope" || style === "arch") {
      const height = style === "arch" ? 0.29 : -0.14;
      const points = Array.from({ length: 9 }, (_, j) =>
        vec(
          (j / 8 - 0.5) * length,
          0.29 + Math.sin((j * Math.PI) / 8) * height,
          z,
        ),
      );
      group.add(
        new T.Line(
          new T.BufferGeometry().setFromPoints(points),
          new T.LineBasicMaterial({ color: trim }),
        ),
      );
    }
  }
  if (style === "covered")
    mesh(group, box, trim, vec(0, 0.65, 0), [length, 0.08, breadth + 0.13]);
}

function fuel(parent, point, index) {
  if ([0, 4, 6, 7].includes(index)) {
    const barrel = new T.Group();
    barrel.position.copy(point);
    parent.add(barrel);
    mesh(
      barrel,
      cylinder,
      { 0: 0x79bdc4, 4: 0x26756b, 6: 0xa45a3d, 7: 0x426581 }[index],
      vec(0, 0, 0),
      [0.09, 0.24, 0.09],
    );
    if (index === 0) {
      mesh(barrel, sphere, 0x79bdc4, vec(0, 0.11, 0), [0.09, 0.06, 0.09]);
      mesh(barrel, cylinder, 0x536473, vec(0, 0.17, 0), [0.029, 0.045, 0.029]);
      return barrel;
    }
    for (const y of [-0.083, 0.083])
      mesh(barrel, cylinder, 0xd5b478, vec(0, y, 0), [0.094, 0.024, 0.094]);
    return barrel;
  }
  if (index === 2)
    return mesh(parent, rock, 0x302e3b, point, [0.107, 0.09, 0.104]);
  if (index === 3) {
    return mesh(parent, box, 0xd2a050, point, [0.18, 0.14, 0.23]);
  }
  const piece = log(parent, point, grove[index][1], 0.53);
  piece.rotation.y = Math.PI / 2;
  return piece;
}

function workshop(parent, point, index) {
  const site = new T.Group();
  parent.add(site);
  site.position.copy(point);
  if (index === 0) {
    for (const z of [-0.27, 0.27]) {
      mesh(
        site,
        cylinder,
        0x78afb5,
        vec(0, 0.3, z),
        [0.21, 0.75, 0.21],
      ).rotation.z = Math.PI / 2;
      for (const x of [-0.35, 0.35])
        mesh(site, sphere, 0x78afb5, vec(x, 0.3, z), [0.14, 0.21, 0.21]);
      mesh(site, box, 0x5f7885, vec(0, 0.075, z), [0.49, 0.15, 0.28]);
    }
    mesh(site, cylinder, 0xead4a2, vec(0.49, 0.48, 0), [0.05, 0.96, 0.05]);
    mesh(site, box, 0xead4a2, vec(0.37, 0.87, 0), [0.24, 0.09, 0.1]);
    mesh(
      site,
      sphere,
      paint(0xffbd65, true),
      vec(0.49, 0.98, 0),
      [0.07, 0.07, 0.07],
    );
    return;
  }
  if (index === 6) {
    const steel = 0xb8774f;
    const head = new T.Group();
    site.add(head);
    for (const x of [-0.27, 0.27]) {
      mesh(site, box, steel, vec(x, 0.67, 0), [0.09, 1.34, 0.12]);
      mesh(site, box, steel, vec(x, 0.05, 0), [0.13, 0.1, 0.59]);
    }
    mesh(site, box, 0x614a46, vec(0, 1.33, 0), [0.7, 0.15, 0.24]);
    mesh(head, box, 0xe9b476, vec(0, 0.85, 0.07), [0.56, 0.16, 0.25]);
    mesh(head, cylinder, 0xcfd2c7, vec(0, 0.43, 0.07), [0.045, 0.86, 0.045]);
    mesh(site, box, 0x644c48, vec(0, 0.07, 0), [0.48, 0.14, 0.5]);
    return (time) => {
      head.position.y = Math.sin(time * 2.4) * 0.19;
    };
  }
  if (index === 7) {
    const metal = 0x56869a;
    for (const x of [-0.36, 0.36])
      for (const z of [-0.27, 0.27]) {
        mesh(
          site,
          box,
          metal,
          vec(x * 0.27, 0.79, z * 0.27),
          [0.066, 1.56, 0.066],
        ).rotation.set(-z * 0.85, 0, x * 0.67);
      }
    for (const y of [0.35, 0.76, 1.17, 1.48]) {
      const w = 0.73 - y * 0.34;
      mesh(site, box, metal, vec(0, y, 0), [w, 0.06, w]);
    }
    const drill = mesh(
      site,
      cylinder,
      0xc4c6ba,
      vec(0, 0.61, 0),
      [0.085, 0.87, 0.085],
    );
    mesh(site, box, paint(0xffbc55, true), vec(0, 1.55, 0), [0.13, 0.09, 0.13]);
    mesh(site, box, 0xb77b47, vec(-0.4, 0.22, -0.21), [0.32, 0.44, 0.4]);
    return (time) => {
      drill.position.y = 0.61 + Math.sin(time * 2.7) * 0.22;
      drill.rotation.y = time * 4;
    };
  }
  if (index === 4) {
    const teal = 0x359d86;
    site.scale.setScalar(1.22);
    mesh(site, box, 0x677879, vec(0, 0.055, 0), [0.65, 0.11, 0.58]);
    for (const z of [-0.16, 0.16]) {
      for (const angle of [-0.27, 0.27]) {
        mesh(
          site,
          box,
          teal,
          vec(0, 0.39, z),
          [0.071, 0.69, 0.069],
        ).rotation.z = angle;
      }
    }
    const beam = new T.Group();
    beam.position.y = 0.73;
    site.add(beam);
    mesh(beam, box, teal, vec(0, 0, 0), [0.9, 0.08, 0.1]);
    mesh(beam, sphere, 0x236e64, vec(0.47, -0.03, 0), [0.12, 0.18, 0.13]);
    mesh(beam, box, 0x9c7654, vec(-0.36, -0.09, 0), [0.19, 0.15, 0.22]);
    const rod = mesh(
      site,
      cylinder,
      0xc8be9c,
      vec(0.47, 0.35, 0),
      [0.018, 0.66, 0.018],
    );
    return (time) => {
      beam.rotation.z = Math.sin(time * 2.1) * 0.28;
      rod.position.y = 0.35 + Math.sin(time * 2.1) * 0.12;
    };
  }
  if (index === 2) {
    mesh(site, rock, 0x595260, vec(0, 0.39, -0.23), [0.74, 0.71, 0.5], true);
    mesh(site, box, 0x222130, vec(0, 0.25, 0.26), [0.49, 0.43, 0.13]);
    for (const x of [-0.27, 0.27]) {
      mesh(site, box, 0xad8159, vec(x, 0.25, 0.35), [0.088, 0.49, 0.11]);
      mesh(
        site,
        box,
        0xa1a1ac,
        vec(x * 0.48, 0.024, 0.54),
        [0.025, 0.048, 0.59],
      );
    }
    mesh(site, box, 0xad8159, vec(0, 0.49, 0.36), [0.66, 0.105, 0.12]);
    mesh(
      site,
      sphere,
      paint(0xffc375, true),
      vec(0, 0.51, 0.45),
      [0.05, 0.05, 0.035],
    );
    return;
  }
  if (index === 3) {
    for (let j = 0; j < 4; j++) {
      mesh(
        site,
        box,
        0x866749,
        vec(0, 0.046, j * 0.12 - 0.18),
        [0.66, 0.09, 0.075],
      );
      for (let k = 0; k < 5; k++)
        mesh(
          site,
          cone,
          0xd9ae62,
          vec(k * 0.13 - 0.26, 0.15, j * 0.12 - 0.18),
          [0.033, 0.23, 0.033],
        );
    }
    return;
  }
  const roof = [0x9a6347, 0x657b85, 0, 0, 0, 0xa86375, 0xc49252, 0x466e77][
    index
  ];
  mesh(
    site,
    box,
    index === 1 ? 0xc8b392 : 0xa58d6f,
    vec(0, 0.23, 0),
    [0.55, 0.45, 0.48],
    true,
  );
  const canopy = mesh(
    site,
    new T.ConeGeometry(1, 1, 4),
    roof,
    vec(0, 0.54, 0),
    [0.47, 0.28, 0.43],
  );
  canopy.rotation.y = Math.PI / 4;
  mesh(
    site,
    box,
    paint(0xf3bf74, true),
    vec(0.11, 0.27, 0.244),
    [0.13, 0.115, 0.022],
  );
}

function workyard(parent, depth, index) {
  const site = new T.Group();
  const animations = [];
  const lumber = Boolean(woods[index]);
  const [, bark] = grove[index];
  const [stone, wall, accent] = shorePalettes[index];
  const machine = (x, z, scale = 1, rotation = 0) => {
    const mount = new T.Group();
    mount.position.set(x, 0, z);
    mount.rotation.y = rotation;
    mount.scale.setScalar(scale);
    parent.add(mount);
    const animate = workshop(mount, vec(0, 0, 0), index);
    if (animate) animations.push(animate);
  };
  if (index === 4 || index === 6) {
    machine(0.34, -0.57, 1, index === 4 ? -0.24 : 0.3);
    machine(depth * 0.35, 0.39, 0.76, index === 4 ? 0.28 : -0.3);
  } else if (index === 2) {
    machine(0.8, -0.54, 0.96, -0.64);
  } else {
    machine(depth * 0.33, lumber ? -0.45 : 0.19, 1, 0.31);
  }
  const crate = (x, z, size, color) => {
    mesh(site, box, color, vec(x, size * 0.34, z), [
      size,
      size * 0.68,
      size * 0.78,
    ]);
    for (const dx of [-0.32, 0.32])
      mesh(site, box, stone, vec(x + dx * size, size * 0.36, z), [
        size * 0.105,
        size * 0.72,
        size * 0.81,
      ]);
  };
  if (lumber) {
    const groveLayout = [
      [-0.81, 0.51, 0.73],
      [-0.36, 0.59, 0.93],
      [0.08, 0.67, 0.67],
      [0.49, 0.7, 0.98],
      [0.93, 0.79, 0.78],
      [depth * 0.39, 0.48, 0.65],
      [0.02, -0.57, 0.69],
      [-0.55, -0.59, 0.55],
    ];
    const spacing = index === 5 ? 0.89 : index === 3 ? 0.96 : 1;
    groveLayout.forEach(([x, z, size], j) =>
      tree(
        site,
        vec(x * spacing, 0, z),
        index,
        size * (j % 2 ? spacing : 1),
        j,
      ),
    );
    for (const [x, z] of [
      [0.38, -0.45],
      [0.59, -0.63],
    ]) {
      mesh(site, cylinder, bark, vec(x, 0.071, z), [0.12, 0.14, 0.12]);
      mesh(site, cylinder, 0xe3b989, vec(x, 0.144, z), [0.105, 0.013, 0.105]);
    }
    for (let j = 0; j < 5; j++) {
      const top = j > 2;
      const z = -0.55 + (top ? j - 2.5 : j) * 0.115;
      log(site, vec(-0.5, top ? 0.14 : 0.057, z), bark, 0.67).rotation.y = 0.12;
    }
    crate(depth * 0.37, -0.72, 0.19, bark);
    for (let j = 0; j < 15; j++) {
      const x = -0.9 + (((j * 17) % 23) / 23) * 2.05;
      const z = (j % 2 ? -1 : 1) * (0.46 + ((j * 7) % 9) * 0.05);
      const tint =
        index === 5 && j % 3 === 0 ? 0xe5a9ab : j % 2 ? 0x6f8354 : 0x879b61;
      if (Math.abs(z) > 0.65 + x * 0.29) continue;
      const size = 0.035 + (j % 4) * 0.016;
      mesh(site, rock, tint, vec(x, size * 0.58, z), [
        size * 1.3,
        size,
        size * 0.87,
      ]);
    }
  } else if (index === 2) {
    for (let j = 0; j < 18; j++) {
      const pile = j < 10;
      const n = j % 10;
      const x = (pile ? 0.69 : -0.49) + (((n * 11) % 9) - 4) * 0.08;
      const z = (pile ? 0.55 : -0.52) + (((n * 7) % 9) - 4) * 0.043;
      const size = 0.068 + (n % 4) * 0.025;
      mesh(
        site,
        rock,
        [0x393543, 0x514958, 0x655a63][j % 3],
        vec(x, size * (j % 2 ? 1.1 : 0.6), z),
        [size * 1.25, size, size],
        true,
      );
    }
    for (const z of [0.42, 0.62]) {
      mesh(site, box, wall, vec(-0.62, 0.043, z), [0.71, 0.036, 0.024]);
      for (let j = 0; j < 5; j++)
        mesh(
          site,
          box,
          0x695649,
          vec(-0.92 + j * 0.14, 0.02, 0.52),
          [0.055, 0.032, 0.3],
        );
    }
    mesh(site, box, 0xa26442, vec(-0.53, 0.16, 0.52), [0.31, 0.17, 0.2]);
    mesh(site, rock, 0x393543, vec(-0.53, 0.24, 0.52), [0.14, 0.09, 0.091]);
    for (const x of [-0.62, -0.44])
      for (const z of [0.425, 0.615])
        mesh(
          site,
          cylinder,
          0x504b55,
          vec(x, 0.082, z),
          [0.054, 0.031, 0.054],
        ).rotation.x = Math.PI / 2;
    crate(1.22, -0.71, 0.22, 0x835c47);
  } else {
    for (const side of [-1, 1]) {
      const x = side < 0 ? -0.65 : 0.56;
      const z = side < 0 ? -0.57 : 0.63;
      if (index === 0 && side === 1) continue;
      mesh(site, box, 0x6f6152, vec(x, 0.022, z), [0.43, 0.044, 0.39]);
      for (const dx of [-0.105, 0.105])
        for (const dz of [-0.1, 0.1])
          fuel(site, vec(x + dx, 0.165, z + dz), index);
    }
    crate(-0.68, 0.51, 0.29, index === 7 ? 0xc98953 : 0x866a53);
    crate(-0.36, 0.55, 0.19, wall);
    const pipeX = depth * 0.34;
    const pipeZ = index === 0 ? -0.49 : -0.82;
    for (const z of [pipeZ - 0.1, pipeZ + 0.1]) {
      mesh(
        site,
        cylinder,
        index === 0 ? 0x5c8a88 : 0x8b7056,
        vec(pipeX, 0.102, z),
        [0.047, 0.52, 0.047],
      ).rotation.z = Math.PI / 2;
      for (const x of [pipeX - 0.21, pipeX + 0.21])
        mesh(site, cylinder, accent, vec(x, 0.081, z), [0.064, 0.156, 0.064]);
    }
    if (index !== 7) {
      for (let j = 0; j < 7; j++) {
        const x = -0.55 + j * 0.19;
        const z = j < 4 ? 0.45 + j * 0.078 : -0.73;
        const size = 0.039 + (j % 3) * 0.017;
        mesh(site, rock, j % 2 ? 0x81786b : 0xa99675, vec(x, size * 0.6, z), [
          size,
          size,
          size * 1.3,
        ]);
      }
    }
  }
  batchScenery(parent, site);
  return (time) => animations.forEach((animate, j) => animate(time + j * 0.83));
}
function workshopLanterns(parent, depth, mist) {
  const paper = new T.MeshStandardMaterial({
    color: 0x8c705e,
    emissive: 0xffa640,
    emissiveIntensity: 0,
    roughness: 0.8,
  });
  const glows = [];
  for (const side of [-1, 1]) {
    const x = depth * 0.31;
    const z = side * 0.97;
    const lanternZ = z - side * 0.2;
    mesh(parent, box, 0x61493b, vec(x, 0.34, z), [0.043, 0.68, 0.043]);
    mesh(parent, box, 0x61493b, vec(x, 0.66, z - side * 0.1), [0.046, 0.045, 0.25]);
    mesh(parent, sphere, paper, vec(x, 0.54, lanternZ), [0.16, 0.2, 0.16]);
    for (const y of [0.452, 0.628])
      mesh(parent, cylinder, 0x77583e, vec(x, y, lanternZ), [0.11, 0.022, 0.11]);
    const glow = mist(0xffb257, 0, 0.76, 0.76);
    glow.position.set(x, 0.54, lanternZ);
    parent.add(glow);
    glows.push(glow);
  }
  return { paper, glows };
}

function hearth(root, mist) {
  const flame = new T.Group();
  flame.position.y = 0.59;
  root.add(flame);
  mesh(root, cylinder, 0x6f7989, vec(0, 0.11, 0), [0.72, 0.22, 0.72], true);
  mesh(root, cylinder, 0x505566, vec(0, 0.35, 0), [0.32, 0.44, 0.32], true);
  mesh(root, cylinder, 0x42333d, vec(0, 0.59, 0), [0.53, 0.12, 0.53]);
  for (let i = 0; i < 10; i++) {
    const a = (i * tau) / 10;
    mesh(root, rock, 0x938883, polar(0.5, a, 0.65), [0.144, 0.12, 0.137]);
  }
  for (let i = 0; i < 3; i++) {
    log(root, vec(0, 0.662, 0), 0x5c3d32, 1.35).rotation.y = i * 1.05;
  }
  const flameShape = new T.LatheGeometry(
    [
      [0.24, -0.46],
      [0.77, -0.36],
      [0.91, -0.2],
      [0.74, -0.03],
      [0.48, 0.17],
      [0.22, 0.35],
      [0, 0.56],
    ].map(([radius, height]) => new T.Vector2(radius, height)),
    8,
  );
  const tongues = [0xf46e31, 0xffaf49, 0xffd568, 0xffedb1].map((color, i) =>
    mesh(
      flame,
      flameShape,
      paint(color, true),
      polar(i * 0.059, i * 2.4, 0.31),
      [0.22 - i * 0.032, 0.8 - i * 0.09, 0.22 - i * 0.032],
    ),
  );
  const sparks = Array.from({ length: 15 }, () =>
    mesh(
      root,
      rock,
      paint(0xffb758, true),
      vec(0, 0, 0),
      [0.026, 0.026, 0.026],
    ),
  );
  const halo = mist(0xff8e3e, 0.16, 3.8, 3.8);
  halo.position.y = 0.83;
  root.add(halo);
  const lamp = new T.PointLight(0xff8942, 4, 6, 2);
  lamp.position.y = 1.05;
  root.add(lamp);
  let delivered = 0;
  let burst = 0;
  let fuelColor = 0xffb758;
  const colors = { dawn: 0xffd096, day: 0xffa24c, dusk: 0xffb95c, night: 0xff8e40 };
  return {
    setTime(time) {
      lamp.color.setHex(colors[time]);
      halo.material.color.copy(lamp.color);
    },
    arrive(amount, index) {
      fuelColor = [
        0xffb758, 0xffebbe, 0xff784c, 0xffca60, 0x8bc9ff, 0xff91aa, 0xffcb7e,
        0xa4ddff,
      ][index];
      burst = Math.max(burst, 0.42 + amount * 0.073);
    },
    reset(amount) {
      delivered = amount;
    },
    tick(time, delta, night, motion) {
      burst = Math.max(0, burst - delta * 1.55);
      const power = Math.min(1, Math.max(0, delivered / 64));
      const flicker = motion
        ? Math.sin(time * 9) * 0.07 + Math.cos(time * 14) * 0.04
        : 0;
      const rise = 0.54 + 3.55 * power + 0.48 * burst + flicker;
      const spread = 0.75 + 1.2 * power;
      flame.scale.set(spread, rise, spread);
      tongues.forEach((part, i) => {
        part.rotation.z = Math.sin(time * 6 + i * 1.7) * 0.18;
        part.position.y = 0.34 + Math.cos(time * 8 + i * 2) * 0.058;
      });
      halo.material.opacity =
        (0.095 + power * 0.22 + burst * 0.1) * (0.62 + night * 0.8);
      halo.scale.setScalar(3.2 + 3.6 * power);
      halo.position.y = 0.83 + power * 1.05;
      lamp.position.y = 1.05 + power * 0.62;
      lamp.distance = 3.3 + 8.2 * Math.sqrt(power);
      lamp.intensity = (4 + 94 * power + 9 * burst) * (0.4 + night * 0.6);
      sparks.forEach((spark, i) => {
        const age = (time * (0.55 + (i % 3) * 0.19) + i * 0.37) % 1;
        spark.material = paint(fuelColor, true);
        spark.visible = motion && i < 3 + power * 10 + burst * 7;
        spark.position.copy(
          polar(
            age * (0.29 + (i % 4) * 0.09),
            i * 2.4 + age,
            0.73 + age * (0.65 + power * 3.1),
          ),
        );
        spark.scale.setScalar(0.029 * (1 - age));
      });
    },
  };
}

function shorelineWaves(root) {
  const positions = [];
  const colors = [];
  const indices = [];
  const steps = 20;
  for (let i = 0; i < 23; i++) {
    const start = i * 2.39996;
    const radius = 6.65 + (i % 5) * 0.72;
    const arc = 0.21 + (i % 4) * 0.08;
    const first = positions.length / 3;
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const taper = Math.sin(Math.PI * t);
      const angle = start + (t - 0.5) * arc;
      const bend = radius + 0.19 * Math.sin(t * Math.PI * 2 + start);
      for (const edge of [-1, 0, 1]) {
        const point = polar(bend + edge * (0.04 + taper * 0.12), angle, -1.222);
        positions.push(point.x, point.y, point.z);
        colors.push(1, 1, 1, edge ? 0 : taper * (0.45 + (i % 4) * 0.15));
      }
      if (!step) continue;
      const row = first + (step - 1) * 3;
      for (let edge = 0; edge < 2; edge++) {
        const a = row + edge;
        indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  const material = new T.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexColors: true,
    toneMapped: false,
  });
  const waves = new T.Mesh(geometry, material);
  root.add(waves);
  return waves;
}

function landscape(root, mist) {
  const waterGeometry = new T.PlaneGeometry(95, 95, 96, 96);
  const waterPositions = waterGeometry.getAttribute("position");
  const waterColors = new T.Float32BufferAttribute(
    new Float32Array(waterPositions.count * 3),
    3,
  );
  waterGeometry.setAttribute("color", waterColors);
  const waterUniforms = {
    uTime: { value: 0 },
    uGlint: { value: new T.Color(0xffffff) },
    uGlintStrength: { value: 0.3 },
  };
  const waterMaterial = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  // Moving sun glints and slow light bands on the sea, strongest near the islands.
  waterMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, waterUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vSea;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSea = position.xy;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec2 vSea;\nuniform float uTime;\nuniform vec3 uGlint;\nuniform float uGlintStrength;",
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float seaR = length(vSea);
        float near = 1.0 - smoothstep(7.0, 30.0, seaR);
        float a = sin(vSea.x * 3.1 + uTime * 0.85 + sin(vSea.y * 2.2 + uTime * 0.5));
        float b = sin(vSea.y * 3.7 - uTime * 0.7 + sin(vSea.x * 1.4 - uTime * 0.3));
        float glint = smoothstep(0.9, 0.995, a * b) * near;
        float band = 0.5 + 0.5 * sin(vSea.x * 0.42 + vSea.y * 0.35 + uTime * 0.25);
        diffuseColor.rgb += uGlint * (glint * uGlintStrength + band * near * uGlintStrength * 0.12);`,
      );
  };
  const water = new T.Mesh(waterGeometry, waterMaterial);
  water.rotation.x = -Math.PI / 2;
  water.position.y = -1.25;
  root.add(water);
  const rippleMaterial = new T.MeshBasicMaterial({
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const ripples = new T.InstancedMesh(box, rippleMaterial, 170);
  const transform = new T.Object3D();
  for (let i = 0; i < ripples.count; i++) {
    transform.position.copy(
      polar(2.2 + ((i * 47) % 139) * 0.17, i * 2.39996, -1.237),
    );
    transform.rotation.y = i * 0.41;
    transform.scale.set(0.15 + (i % 7) * 0.13, 0.012, 0.023 + (i % 3) * 0.013);
    transform.updateMatrix();
    ripples.setMatrixAt(i, transform.matrix);
  }
  root.add(ripples);
  const waves = shorelineWaves(root);
  const seaMist = Array.from({ length: 10 }, (_, i) => {
    const angle = i * tau / 10 + 0.19;
    const anchor = polar(9.2 + (i % 3) * 1.1, angle, -0.92);
    const bank = new T.Group();
    bank.position.copy(anchor);
    root.add(bank);
    const wisps = [-1, 1].map((side) => {
      const wisp = mist(0xb5d4ed, 0, 2.8 + (i % 4) * 0.4, 0.51 + (i % 3) * 0.13);
      wisp.position.copy(polar(side * 0.65, angle + Math.PI / 2, side * 0.09));
      bank.add(wisp);
      return wisp;
    });
    return { bank, anchor, wisps };
  });
  const distant = new T.Group();
  root.add(distant);
  // Each layer keeps its own colour so the time of day can fade it toward the horizon.
  const landLayers = [
    [0x5b8a5e, 0.16],
    [0x4f7d5c, 0.16],
    [0x6b9270, 0.3],
    [0x87a08a, 0.38],
    [0x7f9aa5, 0.6],
  ].map(([base, haze]) => {
    const material = new T.MeshStandardMaterial({ color: base, roughness: 0.95, flatShading: true });
    return { material, base: new T.Color(base), haze };
  });
  for (let i = 0; i < 18; i++) {
    const angle = (i * tau) / 18 + 0.18;
    const p = polar(14.4 + (i % 3) * 1.3, angle, -1.14);
    const radius = 3.4 + (i % 5) * 0.44;
    mesh(distant, ridge, landLayers[i % 2].material, p, [
      radius,
      0.82,
      radius * 0.93,
    ]);
    const hill = p.clone().addScaledVector(polar(1, angle), radius * 0.37);
    const height = 1.1 + ((i * 7) % 11) * 0.24;
    hill.y += height * 0.2;
    const hillShape = mesh(distant, ridge, landLayers[i % 3 ? 2 : 3].material, hill, [
      radius * 0.76,
      height,
      radius * 0.66,
    ]);
    hillShape.rotation.y = i * 1.3;
    // A hazy second range behind, so the horizon reads in layers.
    if (i % 2 === 0) {
      const far = polar(22.5 + (i % 4) * 1.6, angle + 0.17, -1.2);
      const farShape = mesh(distant, ridge, landLayers[4].material, far, [
        4.6 + (i % 3) * 0.9,
        2.3 + ((i * 5) % 7) * 0.55,
        3.4,
      ]);
      farShape.rotation.y = angle;
    }
    for (let j = 0; j < 7; j++) {
      const point = p
        .clone()
        .add(polar(radius * (0.3 + j * 0.065), j * 2.4 + i, 0.58));
      tree(distant, point, i % 3 === 0 ? 1 : 0, 0.45 + ((j + i) % 3) * 0.14);
    }
  }
  const clouds = [];
  const cloudMaterial = new T.MeshStandardMaterial({
    color: 0xf6e7d7,
    roughness: 1,
    fog: false,
  });
  for (let i = 0; i < 8; i++) {
    const cloud = new T.Group();
    const anchor = polar(
      13.2 + (i % 3) * 1.4,
      (i * tau) / 8,
      3.0 + (i % 3) * 0.65,
    );
    cloud.position.copy(anchor);
    root.add(cloud);
    for (let j = 0; j < 5; j++) {
      mesh(
        cloud,
        sphere,
        cloudMaterial,
        vec((j - 2) * 0.52, Math.sin(j * 1.7) * 0.19, Math.cos(j) * 0.23),
        [0.63, 0.34 + (j % 3) * 0.11, 0.49],
      );
    }
    clouds.push({ cloud, anchor });
  }

  // Stars on a far dome; they only show at night (and faintly at dawn).
  const starPoints = [];
  for (let i = 0; i < 420; i++) {
    const n = Math.sin(i * 91.7) * 43758.5453;
    const lift = 0.08 + (n - Math.floor(n)) * 0.9;
    const angle = i * 2.39996;
    const y = Math.pow(lift, 1.4) * 34 + 2;
    const r = Math.sqrt(Math.max(1, 40 * 40 - y * y));
    starPoints.push(Math.cos(angle) * r, y, Math.sin(angle) * r);
  }
  const starGeometry = new T.BufferGeometry();
  starGeometry.setAttribute("position", new T.Float32BufferAttribute(starPoints, 3));
  const starMaterial = new T.PointsMaterial({
    color: 0xe8efff,
    size: 1.7,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new T.Points(starGeometry, starMaterial);
  root.add(stars);

  // Sun or moon: a soft halo with a brighter core, low behind the ranges at dawn and dusk.
  const sky = new T.Group();
  root.add(sky);
  const sunHalo = mist(0xffffff, 0, 13, 13);
  const sunCore = mist(0xffffff, 0, 2.4, 2.4);
  sunHalo.material.fog = sunCore.material.fog = false;
  sky.add(sunHalo, sunCore);

  const palette = {
    dawn: [0x74a6ab, 0x587396, 0xe0bac4, 0xc9e8f2, 0.60, 0.23],
    day: [0x63bbc2, 0x4084a1, 0xd1edda, 0xddf7ee, 0.57, 0.16],
    dusk: [0x836a8d, 0x434866, 0xf2aa91, 0xe5bdcb, 0.69, 0.22],
    night: [0x284760, 0x131c34, 0x8abacb, 0x9dcbea, 0.75, 0.24],
  };
  // horizon haze, cloud colour, sun colour, sun height, halo/core opacity, stars, glint strength
  const skies = {
    dawn: [0xcdb3c0, 0xffe2d6, 0xffc69a, 3.2, 0.55, 0.15, 0.24],
    day: [0xa9cfdf, 0xffffff, 0xfff1cf, 17, 0.3, 0, 0.26],
    dusk: [0x9a7186, 0xf3b39f, 0xff9257, 2.6, 0.7, 0.08, 0.22],
    night: [0x25365a, 0x5c6a8c, 0xd8e4ff, 13, 0.42, 0.85, 0.22],
  };
  let waveOpacity = 0;
  let starOpacity = 0;
  return {
    setTime(time) {
      const [hazeHex, cloudHex, sunHex, sunHeight, sunOpacity, starsOn, glint] = skies[time];
      const haze = new T.Color(hazeHex);
      landLayers.forEach(({ material, base, haze: amount }) => {
        material.color.copy(base).lerp(haze, amount + (time === "night" ? 0.1 : 0));
        if (time === "night") material.color.multiplyScalar(0.72);
      });
      cloudMaterial.color.setHex(cloudHex);
      cloudMaterial.emissive.setHex(cloudHex).multiplyScalar(time === "night" ? 0.08 : 0.22);
      const sunDirection = polar(34, -2.32, sunHeight);
      sunHalo.position.copy(sunDirection);
      sunCore.position.copy(sunDirection);
      sunHalo.material.color.setHex(sunHex);
      sunCore.material.color.setHex(sunHex);
      sunHalo.material.opacity = sunOpacity;
      sunCore.material.opacity = Math.min(1, sunOpacity * 1.8);
      starOpacity = starsOn;
      starMaterial.opacity = starOpacity;
      waterUniforms.uGlint.value.setHex(sunHex);
      waterUniforms.uGlintStrength.value = glint;
      const [nearHex, distantHex, shimmerHex, mistHex, opacity, mistOpacity] = palette[time];
      const near = new T.Color(nearHex);
      const distant = new T.Color(distantHex);
      const shimmer = new T.Color(shimmerHex);
      const color = new T.Color();
      for (let i = 0; i < waterPositions.count; i++) {
        const x = waterPositions.getX(i);
        const y = waterPositions.getY(i);
        const radius = Math.hypot(x, y);
        const current = Math.sin(x * 0.31 + y * 0.24 + Math.sin(y * 0.38));
        const coast = Math.max(0, 1 - Math.abs(radius - 6.6) / 2.7);
        color.copy(near).lerp(distant, T.MathUtils.smoothstep(radius, 4, 27));
        color.lerp(shimmer, 0.055 * current ** 2 + 0.19 * coast ** 2);
        waterColors.setXYZ(i, color.r, color.g, color.b);
      }
      waterColors.needsUpdate = true;
      rippleMaterial.color.copy(shimmer);
      waveOpacity = opacity;
      waves.material.opacity = waveOpacity;
      waves.material.color.copy(shimmer);
      seaMist.forEach(({ wisps }) => {
        wisps.forEach((wisp, i) => {
          wisp.material.color.setHex(mistHex);
          wisp.material.opacity = mistOpacity * (i ? 0.72 : 1);
        });
      });
    },
    drift(time) {
      waterUniforms.uTime.value = time % 1000;
      starMaterial.opacity = starOpacity * (0.86 + 0.14 * Math.sin(time * 1.7));
      stars.rotation.y = time * 0.004;
      waves.rotation.y = Math.sin(time * 0.13) * 0.07;
      waves.material.opacity = waveOpacity * (0.91 + 0.09 * Math.sin(time * 0.65));
      seaMist.forEach(({ bank, anchor }, i) => {
        bank.position.x = anchor.x + Math.sin(time * 0.15 + i) * 0.58;
        bank.position.z = anchor.z + Math.cos(time * 0.10 + i) * 0.43;
      });
      clouds.forEach(({ cloud, anchor }, i) => {
        cloud.position.x = anchor.x + Math.sin(time * 0.18 + i) * 0.95;
        cloud.position.z = anchor.z + Math.cos(time * 0.12 + i) * 0.5;
      });
    },
  };
}

/** Smooth 0→1 between two times. */
function phase(t, from, to) {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}
const RAID_SECONDS = 26;
/**
 * The weekly night raid (守夜): a dark tide rolls in from the sea toward every
 * pillar, thicker where the week was quiet. The hearth and finished buildings
 * send sparks into it. Where the firelight holds, the tide falls back; where it
 * breaks through, it settles on the island and the lights there go out until
 * the next check-in. Nothing built is ever taken down.
 */
function nightTide(root, mist, centers) {
  const fronts = centers.map((center, i) => {
    const a = ((i + 0.5) * tau) / 8;
    const edge = innerEdge + islandDepths[i];
    const group = new T.Group();
    root.add(group);
    const puffs = Array.from({ length: 8 }, (_, k) => {
      const dark = mist(0x140f2a, 0, 3.6 + (k % 3) * 1.1, 2 + (k % 2) * 0.7);
      dark.material.blending = T.NormalBlending;
      const rim = mist(0x8a6cff, 0, 4.4, 2.2);
      group.add(dark, rim);
      return { dark, rim, side: (k - 3.5) * 0.55, lift: 0.35 + (k % 3) * 0.22 };
    });
    const scar = mist(0x1b1730, 0, 3.4, 1.5);
    scar.material.blending = T.NormalBlending;
    scar.position.copy(center).setY(0.45);
    root.add(scar);
    return { a, edge, center, group, puffs, scar, strength: 0, breached: false, fire: 0 };
  });
  const sparks = Array.from({ length: 14 }, () => {
    const s = mist(0xffc66e, 0, 0.6, 0.6);
    root.add(s);
    return { s, from: vec(0, 0, 0), to: vec(0, 0, 0), age: 1, life: 0.9 };
  });
  let t = -1;
  // Raid time follows the wall clock, so slow phones see the same 26 seconds.
  let started = null;
  let offset = 0;
  let previous = 0;
  let plan = null;
  let onStep = null;
  let step = -1;
  let nextSpark = 0;
  const where = (front, r, lift = 0, side = 0) =>
    polar(r, front.a + side / Math.max(r, 1), lift);
  function tideRadius(front, t) {
    const far = front.edge + 9;
    const stop = front.breached ? front.edge * 0.55 : front.edge + 0.9 + (1 - front.strength) * 1.2;
    const advance = phase(t, 3, 14);
    const settle = phase(t, 14, 19);
    if (front.breached) return far + (front.edge + 1 - far) * advance + (stop - front.edge - 1) * settle;
    return far + (stop - far) * advance + (far - stop) * settle;
  }
  function place(front, t) {
    const r = tideRadius(front, t);
    const fade = front.breached ? 1 - 0.55 * phase(t, 19, RAID_SECONDS) : 1 - phase(t, 15, 20);
    const shown = phase(t, 2, 5) * fade * (0.35 + 0.65 * front.strength);
    front.puffs.forEach((p, k) => {
      const sway = Math.sin(t * 0.9 + k * 1.7) * 0.12;
      p.dark.position.copy(where(front, r + (k % 2) * 0.5, p.lift + sway * 0.4, p.side + sway));
      p.rim.position.copy(p.dark.position).setY(p.dark.position.y + 0.12);
      p.dark.material.opacity = 0.95 * shown;
      p.rim.material.opacity = 0.32 * shown;
    });
  }
  return {
    get playing() {
      return t >= 0;
    },
    /** Starts the raid; with reduced motion it jumps straight to the outcome. */
    play(raid, callback, still) {
      plan = raid;
      onStep = callback;
      step = -1;
      fronts.forEach((f) => {
        const front = raid.fronts.find((x) => x.pillar === fronts.indexOf(f));
        f.breached = !!front?.breached;
        f.fire = front?.fire ?? 0;
        f.strength = !front ? 0 : f.breached ? 1 : 1 / (1 + f.fire);
      });
      t = 0;
      offset = still ? RAID_SECONDS : 0;
      started = null;
      nextSpark = 0;
    },
    /** Lingering dark water on pillars that still wait for repair. */
    scars(damaged) {
      fronts.forEach((f, i) => {
        f.scar.material.opacity = damaged[i] ? 0.55 : 0;
      });
    },
    tick(time, fire) {
      if (t < 0) return;
      if (started === null) {
        started = time;
        previous = time;
      }
      const delta = Math.min(0.25, time - previous);
      previous = time;
      t = time - started + offset;
      const steps = [0, 3, 8, 14, 19];
      const now = steps.filter((s) => t >= s).length - 1;
      if (now !== step) {
        step = now;
        onStep?.(step, plan);
      }
      fronts.forEach((f) => place(f, t));
      if (t > 4 && t < 15 && t >= nextSpark) {
        nextSpark = t + 0.35 + Math.random() * 0.3;
        const targets = fronts.filter((f) => f.strength > 0);
        const spark = sparks.find((s) => s.age >= 1);
        if (targets.length && spark) {
          const front = targets[Math.floor(Math.random() * targets.length)];
          spark.from.copy(Math.random() < 0.5 ? vec(0, 1.5, 0) : where(front, front.edge * 0.62, 0.5, (Math.random() - 0.5) * 1.2));
          spark.to.copy(where(front, tideRadius(front, t + 0.8), 0.5, (Math.random() - 0.5) * 1.5));
          spark.age = 0;
          fire.arrive(1, fronts.indexOf(front));
        }
      }
      sparks.forEach((spark) => {
        if (spark.age >= 1) {
          spark.s.material.opacity = 0;
          return;
        }
        spark.age = Math.min(1, spark.age + delta / spark.life);
        spark.s.position.lerpVectors(spark.from, spark.to, spark.age);
        spark.s.position.y += Math.sin(spark.age * Math.PI) * 0.9;
        spark.s.material.opacity = 0.95 * (1 - spark.age * 0.6);
      });
      if (t >= RAID_SECONDS) {
        t = -1;
        fronts.forEach((f) => f.puffs.forEach((p) => {
          p.dark.material.opacity = 0;
          p.rim.material.opacity = 0;
        }));
        onStep?.(5, plan);
      }
    },
  };
}

/**
 * Check-in celebration: the building bounces, sparks burst out of it, and a
 * glowing ember arcs over to the central fire, which flares with a shockwave.
 */
function celebrations(root, mist) {
  const sparks = Array.from({ length: 36 }, () => {
    const spark = mesh(root, rock, paint(0xffd27a, true), vec(0, 0, 0), [0.03, 0.03, 0.03]);
    spark.visible = false;
    return { spark, velocity: vec(0, 0, 0), life: 0 };
  });
  let nextSpark = 0;
  const embers = [];
  const ringGeometry = new T.RingGeometry(0.82, 1, 40);
  const ringMaterial = new T.MeshBasicMaterial({
    color: 0xffc46b,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: T.DoubleSide,
    toneMapped: false,
    blending: T.AdditiveBlending,
  });
  const ring = new T.Mesh(ringGeometry, ringMaterial);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.72;
  ring.visible = false;
  root.add(ring);
  let ringAge = 1;
  const pops = [];
  const hearthPoint = vec(0, 1.05, 0);
  return {
    launch(site, color, onArrive) {
      pops.push({ site, age: 0 });
      const from = site.getWorldPosition(vec(0, 0, 0));
      from.y += 0.35;
      for (let k = 0; k < 14; k++) {
        const item = sparks[nextSpark++ % sparks.length];
        item.spark.material = paint(color, true);
        item.spark.position.copy(from);
        const a = k * 2.39996 + Math.random();
        item.velocity.set(Math.cos(a) * (0.5 + Math.random() * 0.9), 1.6 + Math.random() * 1.4, Math.sin(a) * (0.5 + Math.random() * 0.9));
        item.life = 0.7 + Math.random() * 0.45;
        item.spark.visible = true;
      }
      const core = mesh(root, sphere, paint(0xfff1c8, true), from, [0.07, 0.07, 0.07]);
      const glow = mist(color, 0.85, 1.5, 1.5);
      glow.material.fog = false;
      root.add(glow);
      embers.push({ core, glow, from, age: -0.25, duration: 1.15, onArrive });
    },
    /** A wider, many-coloured burst for a finished building. */
    confetti(site) {
      const from = site.getWorldPosition(vec(0, 0, 0));
      from.y += 0.5;
      const colors = [0xffd27a, 0xff8f8f, 0x9fd8ff, 0xb9f0a0, 0xffffff, 0xd9a6ff];
      for (let k = 0; k < sparks.length; k++) {
        const item = sparks[nextSpark++ % sparks.length];
        item.spark.material = paint(colors[k % colors.length], true);
        item.spark.position.copy(from);
        const a = k * 2.39996;
        const speed = 0.8 + Math.random() * 1.2;
        item.velocity.set(Math.cos(a) * speed, 2.4 + Math.random() * 1.8, Math.sin(a) * speed);
        item.life = 1 + Math.random() * 0.6;
        item.spark.visible = true;
      }
      ringAge = 0;
      ring.position.set(from.x, from.y - 0.45, from.z);
    },
    tick(delta) {
      for (const item of sparks) {
        if (!item.spark.visible) continue;
        item.life -= delta;
        item.velocity.y -= 4.2 * delta;
        item.spark.position.addScaledVector(item.velocity, delta);
        item.spark.scale.setScalar(Math.max(0, item.life) * 0.05);
        if (item.life <= 0) item.spark.visible = false;
      }
      for (let k = pops.length - 1; k >= 0; k--) {
        const pop = pops[k];
        pop.age += delta;
        const bounce = Math.exp(-5 * pop.age) * Math.sin(pop.age * 15);
        pop.site.scale.set(1 - bounce * 0.25, 1 + bounce * 0.6, 1 - bounce * 0.25);
        if (pop.age > 1.4) {
          pop.site.scale.setScalar(1);
          pops.splice(k, 1);
        }
      }
      for (let k = embers.length - 1; k >= 0; k--) {
        const ember = embers[k];
        ember.age += delta;
        const t = Math.min(1, Math.max(0, ember.age / ember.duration));
        const ease = t * t * (3 - 2 * t);
        const point = ember.from.clone().lerp(hearthPoint, ease);
        point.y += Math.sin(Math.PI * ease) * 1.6;
        ember.core.position.copy(point);
        ember.glow.position.copy(point);
        ember.glow.scale.setScalar(1.5 + Math.sin(ember.age * 20) * 0.15);
        if (t >= 1) {
          root.remove(ember.core, ember.glow);
          ember.glow.material.dispose();
          embers.splice(k, 1);
          ringAge = 0;
          ring.position.set(0, 0.72, 0);
          ember.onArrive?.();
        }
      }
      if (ringAge < 1) {
        ringAge = Math.min(1, ringAge + delta * 1.3);
        ring.visible = ringAge < 1;
        ring.scale.setScalar(0.4 + ringAge * 2.6);
        ringMaterial.opacity = (1 - ringAge) * 0.85;
      }
    },
    dispose() {
      ringGeometry.dispose();
      ringMaterial.dispose();
    },
  };
}

export function makeTimberIslands(pillars, mist, onDelivery, events = {}) {
  const root = new T.Group();
  swaying = [];
  const scenery = landscape(root, mist);
  const hub = new T.Group();
  root.add(hub);
  const base = new T.CylinderGeometry(
    coreEdge / Math.cos(Math.PI / 8),
    1.59,
    0.35,
    8,
  );
  mesh(hub, base, 0x8a936b, vec(0, -0.175, 0), [1, 1, 1], true);
  const rim = new T.Group();
  const halfSide = coreEdge * Math.tan(Math.PI / 8);
  const gate = 0.46;
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * tau) / 8;
    for (const side of [-1, 1]) {
      const edge = new T.Group();
      edge.position.copy(polar(coreEdge - 0.058, angle));
      edge.rotation.y = -angle;
      rim.add(edge);
      const middle = (side * (gate + halfSide)) / 2;
      const span = halfSide - gate;
      mesh(edge, box, 0x7d796e, vec(0, 0.06, middle), [0.12, 0.12, span]);
      mesh(edge, box, 0xb7a688, vec(0, 0.135, middle), [0.15, 0.036, span]);
    }
  }
  batchScenery(hub, rim);
  const sleepMaterial = makeSleeper();
  const fire = hearth(hub, mist);
  const lanterns = [];
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8;
    const post = polar(1.23, a, 0.28);
    mesh(hub, cylinder, 0x695344, post, [0.033, 0.56, 0.033]);
    const lamp = new T.MeshStandardMaterial({
      color: 0xf5c277,
      emissive: 0xffa34f,
      roughness: 0.65,
    });
    lanterns.push(lamp);
    mesh(hub, box, lamp, polar(1.23, a, 0.57), [0.14, 0.18, 0.14]);
    mesh(hub, cone, 0x654e4a, polar(1.23, a, 0.69), [0.13, 0.12, 0.13]);
  }

  const dots = [];
  const builds = [];
  const weeds = [];
  const routes = [];
  const centers = [];
  const labelPoints = [];
  const pickables = [hub];
  hub.userData.pillar = 8;
  pillars.forEach((pillar, i) => {
    const a = ((i + 0.5) * tau) / 8;
    const depth = islandDepths[i];
    const center = polar(innerEdge + depth / 2, a);
    const outward = polar(1, a);
    const lateral = vec(-outward.z, 0, outward.x);
    centers.push(center);
    labelPoints.push([
      polar(innerEdge + depth + 0.32, a, -0.43),
      polar(innerEdge + depth + 1.75, a, -0.68),
    ]);
    const land = new T.Group();
    land.position.copy(center);
    land.userData.pillar = i;
    root.add(land);
    pickables.push(land);
    const terrain = [
      0x6e8b69, 0x96a76e, 0x716576, 0xb0a072, 0xb89c73, 0x8a946f, 0xa39461,
      0x657f8d,
    ][i];
    const shore = new T.Group();
    shore.rotation.y = -a;
    land.add(shore);
    outerIsland(shore, depth, terrain, i);
    if (i === 7) {
      for (let j = 0; j < 6; j++) {
        mesh(
          land,
          cylinder,
          0x496678,
          polar(1.36, (j * tau) / 6, -0.66),
          [0.11, 1.18, 0.11],
        );
      }
    }
    const machinery = workyard(shore, depth, i);
    const celebration = workshopLanterns(shore, depth, mist);
    const heading = outward.clone().negate();
    const ramp = polar(innerEdge + 0.06, a);
    const entrance = polar(coreEdge - 0.06, a);
    bridge(root, ramp, entrance, i);
    const workers = pillar.checked.map((checked, j) => {
      const actor = courier(
        i === 2
          ? 0x555c69
          : i === 4 || i === 7
            ? 0x267a83
            : uniforms[(i + (j % 2)) % uniforms.length],
        i,
      );
      actor.root.scale.setScalar(0.72);
      const sleep = new T.Sprite(sleepMaterial);
      sleep.position.set(0, 0.48, -0.37);
      sleep.scale.set(0.56, 0.28, 1);
      actor.root.add(sleep);
      const cargo = fuel(actor.upper, vec(0, 0.26, 0.23), i);
      cargo.visible = false;
      root.add(actor.root);
      const side = j < 4 ? -1 : 1;
      const row = j % 4;
      const x = depth * (-0.13 + row * 0.133);
      const restZ = (innerEdge + depth / 2 + x) * Math.tan(Math.PI / 8) - 0.35;
      const home = center
        .clone()
        .addScaledVector(outward, x)
        .addScaledVector(lateral, side * restZ);
      const loading = center
        .clone()
        .addScaledVector(outward, 0.05 + row * 0.19)
        .addScaledVector(lateral, side * (0.11 + (row % 2) * 0.1));
      const restYaw = -a + (side < 0 ? Math.PI : 0);
      actor.root.position.copy(checked ? loading : home);
      actor.root.rotation.y = restYaw;
      const lane = ((j % 2) - 0.5) * 0.15;
      const offset = vec(-heading.z * lane, 0, heading.x * lane);
      const waypoints = [
        loading,
        ramp.clone().add(offset),
        entrance.clone().add(offset),
        polar(0.87, a + lane),
      ];
      let distance = 0;
      const path = waypoints.slice(1).map((to, step) => {
        const from = waypoints[step];
        const length = from.distanceTo(to);
        const segment = { from, to, start: distance, length };
        distance += length;
        return segment;
      });
      const pace = 0.78 + Math.random() * 0.32;
      return {
        actor,
        sleep,
        cargo,
        home,
        restYaw,
        loading,
        path,
        distance,
        outbound: distance / pace,
        inbound: distance / (pace * 1.12),
        strideRate: pace * 15,
        elapsed: checked ? -Math.random() * 3.8 : 0,
        checked,
        delivered: false,
      };
    });
    routes.push({ workers, machinery, celebration, complete: false });
    dots.push(
      pillar.checked.map((checked, j) =>
        mesh(
          land,
          rock,
          paint(checked ? 0xffcb77 : 0x758fa5, true),
          polar(1.035, ((j + 0.5) * tau) / 8 + a, 0.088),
          [0.071, 0.059, 0.071],
        ),
      ),
    );
    builds.push(pillar.checked.map((_, j) => building(land, polar(1.035, ((j + 0.5) * tau) / 8 + a, 0.088), roofColors[i % roofColors.length])));
    weeds.push(overgrowth(land, i));
  });

  let selected = 0;
  let smokers = [];
  let tide = null;
  const growth = (p) => p.growth ?? p.checked.map(Number);
  const count = () => {
    let built = 0,
      active = 0;
    for (const p of pillars) {
      built += growth(p).reduce((s, r) => s + Math.min(1, r), 0);
      active += p.checked.filter(Boolean).length;
    }
    return 0.85 * built + 0.15 * active;
  };
  fire.reset(count());
  tide = nightTide(root, mist, centers);

  function highlight(index) {
    selected = index;
    routes.forEach((route, i) => {
      route.complete = growth(pillars[i]).every((r) => r >= 1) && !pillars[i].neglected && !pillars[i].damaged;
      route.celebration.paper.color.setHex(route.complete ? 0xffce83 : 0x8c705e);
    });
    dots.forEach((group, i) =>
      group.forEach((marker, j) => {
        const checked = pillars[i].checked[j];
        marker.material = paint(
          checked ? 0xffcb77 : i === selected ? 0xb1dcff : 0x758fa5,
          true,
        );
        marker.scale.setScalar(checked ? 0.091 : 0.064);
      }),
    );
    builds.forEach((list, i) =>
      list.forEach((b, j) => {
        const before = b.stage;
        b.set(buildStage(growth(pillars[i])[j] ?? 0), !!pillars[i].neglected, !!pillars[i].damaged);
        // Finishing a building is the bigger moment: confetti, a fanfare, and "完工".
        if (before >= 0 && before < 4 && b.stage >= 4) {
          cheers.confetti(b.site);
          events.complete?.(b.site.getWorldPosition(vec(0, 0, 0)).add(vec(0, 1.05, 0)));
        }
      }),
    );
    weeds.forEach((group, i) => {
      group.visible = !!pillars[i].neglected;
    });
    smokers = builds.flat().filter((b) => b.smoking);
    tide?.scars(pillars.map((p) => !!p.damaged));
  }

  function walk(route, from, to, progress, stride) {
    const { actor } = route;
    actor.root.position.copy(from).lerp(to, progress);
    actor.root.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    actor.upper.position.y = Math.abs(stride) * 0.041;
    actor.legs[0].rotation.x = stride * 0.52;
    actor.legs[1].rotation.x = -stride * 0.52;
  }

  function rest(worker) {
    worker.actor.root.position.copy(
      worker.checked ? worker.loading : worker.home,
    );
    worker.actor.root.rotation.y = worker.restYaw;
    worker.actor.pose.rotation.x = worker.checked ? 0 : -Math.PI / 2;
    worker.actor.pose.position.y = worker.checked ? 0 : 0.13;
    worker.sleep.visible = !worker.checked;
    worker.actor.upper.position.y = 0;
    worker.actor.legs.forEach((leg) => {
      leg.rotation.x = 0;
    });
    worker.actor.arms.forEach((arm) => {
      arm.rotation.x = 0;
    });
    worker.cargo.visible = false;
  }

  function advance(worker, index, delta, motion) {
    if (!worker.checked || !motion) {
      rest(worker);
      return;
    }
    worker.elapsed += delta;
    if (worker.elapsed < 0) {
      rest(worker);
      return;
    }
    const { actor, path, distance, outbound, inbound, strideRate } = worker;
    const t = worker.elapsed;
    if (t >= outbound + inbound) {
      // Vary each loading break so the workers don't settle into a repeating wave.
      worker.elapsed = -(0.55 + Math.random() * 1.85);
      worker.delivered = false;
      rest(worker);
      return;
    }
    actor.pose.rotation.x = 0;
    actor.pose.position.y = 0;
    worker.sleep.visible = false;
    const carrying = t < outbound;
    const progress = carrying ? t / outbound : 1 - (t - outbound) / inbound;
    const traveled = progress * distance;
    const segment =
      path.find((part) => traveled < part.start + part.length) ?? path.at(-1);
    const fraction = (traveled - segment.start) / segment.length;
    const stride = Math.sin(t * strideRate);
    if (carrying) walk(worker, segment.from, segment.to, fraction, stride);
    else walk(worker, segment.to, segment.from, 1 - fraction, stride);
    worker.cargo.visible = carrying;
    actor.arms.forEach((arm) => {
      arm.rotation.x = carrying ? -1.05 : 0;
    });
    if (!worker.delivered && !carrying) {
      worker.delivered = true;
      fire.arrive(1, index);
      if (index === selected) {
        const [, label, unit] = workshops[index];
        onDelivery?.("送達 · 1" + unit + label);
      }
    }
  }

  const trees = swaying;
  swaying = null;
  const cheers = celebrations(root, mist);
  const smoke = chimneySmoke(root);
  const fuelColors = [0xffb758, 0xffebbe, 0xff784c, 0xffca60, 0x8bc9ff, 0xff91aa, 0xffcb7e, 0xa4ddff];

  return {
    root,
    pieces: [],
    centers,
    pickables,
    labelPoints,
    dispose() {
      sleepMaterial.map.dispose();
      cheers.dispose();
      smoke.dispose();
    },
    setTime(time) {
      scenery.setTime(time);
      fire.setTime(time);
      smoke.setTime(time);
    },
    highlight,
    playRaid(raid, onStep, still) {
      tide.play(raid, (step, plan) => {
        // The outcome lands on the islands once the tide settles.
        if (step >= 4)
          plan.breached.forEach((p) => {
            pillars[p].damaged = true;
          });
        if (step >= 4) highlight(selected);
        onStep?.(step, plan);
      }, still);
    },
    refresh(change) {
      highlight(selected);
      fire.reset(count());
      if (!change) return;
      if (change.done) {
        const site = builds[change.pillar]?.[change.action]?.site;
        if (site) {
          const [, label, unit] = workshops[change.pillar];
          events.sound?.("check");
          events.cheer?.(site.getWorldPosition(vec(0, 0, 0)).add(vec(0, 0.45, 0)), `+1 ${unit}${label}`);
          cheers.launch(site, fuelColors[change.pillar], () => {
            fire.arrive(4, change.pillar);
            events.sound?.("flare");
          });
        }
      } else if (change.done === false) events.sound?.("uncheck");
      const worker = routes[change.pillar].workers[change.action];
      if (!worker) return;
      worker.checked = pillars[change.pillar].checked[change.action];
      worker.elapsed = -(0.08 + Math.random() * 0.62);
      worker.delivered = false;
      rest(worker);
    },
    tick(time, delta, light, motion) {
      if (motion) {
        scenery.drift(time);
        for (const group of trees) {
          const phase = group.userData.sway;
          group.rotation.z = Math.sin(time * 1.25 + phase) * 0.035 + Math.sin(time * 2.9 + phase * 1.7) * 0.012;
          group.rotation.x = Math.cos(time * 1.05 + phase * 0.8) * 0.025;
        }
      }
      cheers.tick(motion ? delta : 10);
      smoke.tick(motion ? time : 0.4, smokers);
      routes.forEach((route, index) => {
        if (motion) route.machinery?.(time + index * 0.47);
        route.workers.forEach((worker) =>
          advance(worker, index, delta, motion),
        );
        route.celebration.paper.emissiveIntensity = route.complete ? 0.8 + light * 2.8 : 0;
        route.celebration.glows.forEach((glow) => {
          glow.material.opacity = route.complete ? 0.1 + light * 0.32 : 0;
          glow.visible = route.complete;
        });
      });
      tide.tick(time, fire);
      fire.tick(time, delta, light, motion);
      lanterns.forEach((lamp) => {
        lamp.emissiveIntensity = light * 1.9;
      });
    },
  };
}
