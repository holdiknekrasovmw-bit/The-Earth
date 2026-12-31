/* "Optimization" for Eat the Earth (on unless the player turns it off).

   Only the player's main camera is affected. Shadow, reflection and hand cameras
   always see the original scene, and the game's meshes are never edited, so
   lighting, eating and collisions work exactly as before.

   1. Terrain LOD        – huge meshes are split into chunks (frustum culled one by
                           one) and drawn with a simplified index buffer whose error
                           stays within a few pixels. Chunk borders are locked.
   2. Lawn thinning      – far grass draws fewer instances.
   3. Occlusion culling  – GPU queries on bounding boxes of houses, cars, fences…
   4. Static batching    – still meshes that share a material become one draw call
                           (devices with 6 GB of memory or more).
   5. Distance streaming – sub-pixel zones release their GPU buffers.
   6. Warm-up            – shaders and buffers are prepared one zone at a time.
   The allowed error follows the game's automatic quality level.               */
(() => {
  "use strict";
  const STORE = "earth-cake.optimize.v2";
  // Per quality tier, sharpest first: [smallest object radius, LOD error], in buffer pixels.
  const TIERS = [[0.7, 0.8], [1.2, 1.6], [2, 2.6], [2.8, 4]];
  let minPixels = 0.7, lodPixels = 0.8;
  const LOD_FROM = 60000; // triangles (the terrain)
  // Merged batches keep a second copy of their vertices; only roomy devices can afford it.
  const BATCHING = (navigator.deviceMemory || 4) >= 6;
  const CHUNK = 24000; // triangles per terrain chunk
  const CELL = 60; // batching cell, world units
  const UNLOAD_AFTER = 20000; // ms
  const STREAM_PER_FRAME = 3;

  let enabled = true;
  try {
    enabled = localStorage.getItem(STORE) !== "off";
  } catch {}

  const stats = { fps: 0, drawCalls: 0, lodMeshes: 0, lodPending: 0, lodSaved: 0, lodMB: 0, occluded: 0, merged: 0, tiny: 0, unloaded: 0, batches: 0, zones: 0 };
  let lane = null, renderer = null, three = null, originalRender = null;
  let zones = [], batches = [], proxyGroup = null;
  let memberOf = new WeakMap(), zoneOf = new WeakMap(), proxyOf = new WeakMap(), dynamic = new WeakSet(), home = new WeakMap();
  let serial = 0, builtScene = null, buildQueue = [], warmQueue = [], nextWarm = 0, warmed = null, rebuildAt = Infinity;
  let admit = 0;
  const frame = { occluded: 0, merged: 0, tiny: 0 };

  /* ------------------------------------------------------------ three.js classes, taken from live objects */
  const classWith = (object, method) => {
    for (let p = Object.getPrototypeOf(object); p; p = Object.getPrototypeOf(p))
      if (Object.prototype.hasOwnProperty.call(p, method)) return p.constructor;
    return null;
  };
  function findClasses(scene) {
    let mesh = null, basic = null, group = null;
    scene.traverse((o) => {
      if (o.isGroup && !group) group = o.constructor;
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh) return;
      if (!mesh && o.geometry.attributes.position && !o.geometry.attributes.position.isInterleavedBufferAttribute) mesh = o;
      if (!basic && o.material?.type === "MeshBasicMaterial") basic = o.material;
    });
    if (!mesh || !group) return null;
    return {
      Mesh: mesh.constructor,
      Group: group,
      Geometry: classWith(mesh.geometry, "setAttribute"),
      Attribute: classWith(mesh.geometry.attributes.position, "copyAt"),
      Material: basic || mesh.material,
    };
  }

  /* ------------------------------------------------------------ geometry helpers */
  function worldSphere(o, out) {
    const g = o.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const c = g.boundingSphere.center, e = o.matrixWorld.elements;
    out.x = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
    out.y = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
    out.z = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
    out.r = g.boundingSphere.radius * Math.sqrt(Math.max(
      e[0] * e[0] + e[1] * e[1] + e[2] * e[2],
      e[4] * e[4] + e[5] * e[5] + e[6] * e[6],
      e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
    return out;
  }
  const sphere = { x: 0, y: 0, z: 0, r: 0 };
  function pixels(s, camera) {
    const c = camera.matrixWorld.elements;
    const d = Math.hypot(s.x - c[12], s.y - c[13], s.z - c[14]);
    return d <= s.r ? Infinity : (s.r / d) * camera.projectionMatrix.elements[5] * renderer.domElement.height * 0.5;
  }
  function bounds(meshes) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const { min: a, max: b } = m.geometry.boundingBox, e = m.matrixWorld.elements;
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? b.x : a.x, y = i & 2 ? b.y : a.y, z = i & 4 ? b.z : a.z;
        for (let k = 0; k < 3; k++) {
          const v = e[k] * x + e[4 + k] * y + e[8 + k] * z + e[12 + k];
          min[k] = Math.min(min[k], v);
          max[k] = Math.max(max[k], v);
        }
      }
    }
    return { min, max };
  }
  const triangles = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

  /* ------------------------------------------------------------ zones */
  function makeZones(scene) {
    const roots = [];
    for (const top of scene.children) {
      if (top.name !== "Sycamore Lane" && top.name !== "Watershed") continue;
      for (const child of top.children) {
        if (!child.isGroup) continue;
        if (child.name === "Parked cars") roots.push(...child.children);
        else roots.push(child);
      }
    }
    proxyGroup = new three.Group();
    proxyGroup.name = "Optimization probes";
    const material = three.Material.clone();
    Object.assign(material, { colorWrite: false, depthWrite: false, transparent: false, vertexColors: false, map: null, side: 2, fog: false });
    for (const root of roots) {
      const meshes = [];
      root.traverse((o) => o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.geometry.attributes.position && meshes.push(o));
      if (!meshes.length) continue;
      const zone = { root, meshes, box: bounds(meshes), proxy: null, hidden: false, streak: 0, seen: -9, far: 0, unloaded: false, streaming: 0 };
      for (const m of meshes) {
        zoneOf.set(m, zone);
        const e = m.matrixWorld.elements;
        home.set(m, [e[12], e[13], e[14]]);
      }
      zones.push(zone);
      const size = zone.box.max.map((v, i) => v - zone.box.min[i]);
      const tris = meshes.reduce((n, m) => n + triangles(m.geometry), 0);
      // Very large zones practically never disappear behind something else.
      if (Math.max(...size) < 45 && (meshes.length >= 6 || tris > 15000)) {
        zone.proxy = makeBox(zone.box, material);
        proxyOf.set(zone.proxy, zone);
        proxyGroup.add(zone.proxy);
      }
    }
    scene.add(proxyGroup);
    warmQueue = zones.slice();
  }
  function makeBox({ min, max }, material) {
    const pad = 0.25;
    const p = new Float32Array(24);
    for (let i = 0; i < 8; i++)
      for (let k = 0; k < 3; k++) p[i * 3 + k] = i & (1 << k) ? max[k] + pad : min[k] - pad;
    const index = new Uint16Array([0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6]);
    const g = new three.Geometry();
    g.setAttribute("position", new three.Attribute(p, 3));
    g.setAttribute("normal", new three.Attribute(new Float32Array(24), 3));
    g.setIndex(new three.Attribute(index, 1));
    g.computeBoundingSphere();
    const box = new three.Mesh(g, material);
    box.name = "Occlusion probe";
    box.occlusionTest = true;
    box.renderOrder = 1000; // after every opaque surface, so the depth buffer is complete
    box.castShadow = box.receiveShadow = false;
    box.matrixAutoUpdate = false;
    box.raycast = () => {};
    return box;
  }
  function cameraNear(zone, camera) {
    const c = camera.matrixWorld.elements, pad = 1.5;
    for (let k = 0; k < 3; k++)
      if (c[12 + k] < zone.box.min[k] - pad || c[12 + k] > zone.box.max[k] + pad) return false;
    return true;
  }

  /* ------------------------------------------------------------ static batching */
  function batchable(o) {
    const m = o.material, g = o.geometry;
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || dynamic.has(o)) return false;
    if (!m || Array.isArray(m) || m.transparent || !/^Mesh(Standard|Physical)Material$/.test(m.type)) return false;
    for (const key in m) if (key.endsWith("Node") && m[key]) return false;
    if (Object.keys(o.userData).some((k) => k !== "tree")) return false;
    if (Object.prototype.hasOwnProperty.call(o, "onBeforeRender") || o.renderOrder !== 0) return false;
    if (Object.keys(g.morphAttributes).length || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
    for (const a of Object.values(g.attributes)) if (a.isInterleavedBufferAttribute) return false;
    if (g.attributes.position.count > 30000) return false;
    for (let p = o; p; p = p.parent) if (!p.visible || p.isClippingGroup) return false;
    return true;
  }
  function planBatches(scene) {
    const groups = new Map();
    for (const top of scene.children) {
      if (top.name !== "Sycamore Lane" && top.name !== "Watershed") continue;
      top.traverse((o) => {
        if (!batchable(o) || memberOf.has(o)) return;
        const g = o.geometry, s = worldSphere(o, sphere);
        if (s.r > 24 || triangles(g) > 2500) return; // big meshes cull better on their own
        const layout = Object.keys(g.attributes).sort().map((n) => {
          const a = g.attributes[n];
          return `${n}:${a.itemSize}:${a.normalized ? 1 : 0}:${a.array.constructor.name}`;
        }).join();
        const key = [o.material.uuid, layout, o.receiveShadow, o.layers.mask, Math.floor(s.x / CELL), Math.floor(s.z / CELL)].join("|");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(o);
      });
    }
    buildQueue = [...groups.values()].filter((list) => list.length > 1);
  }
  function buildBatch(members) {
    members = members.filter(batchable);
    if (members.length < 2) return;
    const first = members[0];
    const names = Object.keys(first.geometry.attributes);
    let vertexCount = 0, indexCount = 0;
    for (const m of members) {
      vertexCount += m.geometry.attributes.position.count;
      indexCount += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count;
    }
    if (vertexCount > 120000) {
      const half = members.length >> 1;
      buildQueue.push(members.slice(0, half), members.slice(half));
      return;
    }
    const arrays = {};
    for (const n of names) {
      const a = first.geometry.attributes[n];
      arrays[n] = new a.array.constructor(vertexCount * a.itemSize);
    }
    const index = new Uint32Array(indexCount);
    let v = 0, i = 0;
    for (const m of members) {
      const g = m.geometry, count = g.attributes.position.count, e = m.matrixWorld.elements;
      const [a, b, c, , d, f, h, , j, k, l] = e;
      // Cofactors of the 3×3 part: the normal matrix up to scale.
      const n0 = f * l - h * k, n1 = h * j - d * l, n2 = d * k - f * j;
      const n3 = c * k - b * l, n4 = a * l - c * j, n5 = b * j - a * k;
      const n6 = b * h - c * f, n7 = c * d - a * h, n8 = a * f - b * d;
      const det = a * n0 + b * n1 + c * n2, sign = det < 0 ? -1 : 1;
      for (const name of names) arrays[name].set(g.attributes[name].array.subarray(0, count * g.attributes[name].itemSize), v * g.attributes[name].itemSize);
      const p = arrays.position, nr = arrays.normal, t = arrays.tangent;
      for (let q = 0; q < count; q++) {
        let o = (v + q) * 3;
        const x = p[o], y = p[o + 1], z = p[o + 2];
        p[o] = a * x + d * y + j * z + e[12];
        p[o + 1] = b * x + f * y + k * z + e[13];
        p[o + 2] = c * x + h * y + l * z + e[14];
        if (nr) {
          const X = nr[o], Y = nr[o + 1], Z = nr[o + 2];
          const u = n0 * X + n1 * Y + n2 * Z, w = n3 * X + n4 * Y + n5 * Z, s = n6 * X + n7 * Y + n8 * Z;
          const len = (Math.hypot(u, w, s) || 1) * sign;
          nr[o] = u / len;
          nr[o + 1] = w / len;
          nr[o + 2] = s / len;
        }
        if (t) {
          o = (v + q) * 4;
          const X = t[o], Y = t[o + 1], Z = t[o + 2];
          const u = a * X + d * Y + j * Z, w = b * X + f * Y + k * Z, s = c * X + h * Y + l * Z;
          const len = Math.hypot(u, w, s) || 1;
          t[o] = u / len;
          t[o + 1] = w / len;
          t[o + 2] = s / len;
        }
      }
      const src = g.index?.array, n = g.index ? g.index.count : count;
      for (let q = 0; q < n; q += 3) {
        const A = src ? src[q] : q, B = src ? src[q + 1] : q + 1, C = src ? src[q + 2] : q + 2;
        index[i++] = v + A;
        index[i++] = v + (det < 0 ? C : B);
        index[i++] = v + (det < 0 ? B : C);
      }
      v += count;
    }
    // Positions and normals in packed integer formats cannot hold world coordinates.
    if (!(arrays.position instanceof Float32Array) || (arrays.normal && !(arrays.normal instanceof Float32Array))) return;
    const geometry = new three.Geometry();
    for (const name of names) {
      const a = first.geometry.attributes[name];
      geometry.setAttribute(name, new three.Attribute(arrays[name], a.itemSize, a.normalized));
    }
    geometry.setIndex(new three.Attribute(index, 1));
    geometry.computeBoundingSphere();
    const mesh = new three.Mesh(geometry, first.material);
    mesh.name = "Batched " + (first.name || first.material.type);
    mesh.receiveShadow = first.receiveShadow;
    mesh.castShadow = false;
    mesh.frustumCulled = true;
    mesh.layers.mask = first.layers.mask;
    mesh.matrixAutoUpdate = false;
    const batch = {
      mesh, drawn: -1, alive: true,
      members: members.map((m) => ({
        object: m, geometry: m.geometry, material: m.material, version: m.geometry.attributes.position.version,
        matrix: m.matrixWorld.elements.slice(),
      })),
    };
    for (const m of members) memberOf.set(m, batch);
    batches.push(batch);
  }
  // Anything that moves, is hidden, recoloured by swapping, or eaten leaves its batch.
  function validate(batch, scene) {
    let changed = false, shown = 0;
    for (const m of batch.members) {
      const o = m.object;
      let same = o.geometry === m.geometry && o.material === m.material && m.geometry.attributes.position.version === m.version;
      const e = o.matrixWorld.elements;
      for (let i = 0; same && i < 16; i++) if (e[i] !== m.matrix[i]) same = false;
      let visible = true, root = o;
      for (;;) {
        visible &&= root.visible;
        if (!root.parent) break;
        root = root.parent;
      }
      if (!same || root !== scene) {
        dynamic.add(o);
        changed = true;
      } else if (visible) shown++;
    }
    // Fully hidden batches are simply never asked for; partly hidden ones must be split.
    return !changed && (shown === 0 || shown === batch.members.length);
  }
  function dropBatch(batch) {
    batch.alive = false;
    for (const m of batch.members) memberOf.delete(m.object);
    batch.mesh.geometry.dispose();
  }

  /* ------------------------------------------------------------ level of detail */
  const lods = new WeakMap(); // source geometry -> entry (survives rebuilds of everything else)
  const jobs = [];
  let pumping = false, saved = 0;

  function eligible(o) {
    const g = o.geometry, m = o.material;
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || Array.isArray(m) || !m || m.transparent) return false;
    if (!g?.index || g.index.count < LOD_FROM * 3 || g.groups.length || g.drawRange.start || g.drawRange.count !== Infinity) return false;
    const p = g.attributes.position;
    if (!p || !(p.array instanceof Float32Array) || Object.keys(g.morphAttributes).length) return false;
    return !Object.values(g.attributes).some((a) => a.isInterleavedBufferAttribute);
  }
  function lodEntry(object) {
    const g = object.geometry;
    let entry = lods.get(g);
    if (!entry) {
      if (!eligible(object) || !globalThis.__eteSimplifier?.supported) return null;
      entry = { geometry: g, index: g.index, indexVersion: g.index.version, version: g.attributes.position.version, chunks: null, meshes: new WeakMap() };
      lods.set(g, entry);
      jobs.push(buildLod(entry));
      const gone = () => {
        g.removeEventListener("dispose", gone);
        lods.delete(g);
        entry.dead = true;
        for (const c of entry.chunks || []) for (const l of c.levels) l.geometry?.dispose();
      };
      g.addEventListener("dispose", gone);
      pump();
    }
    // Carved or rewritten terrain is drawn exactly as the game made it, then rebuilt.
    if (g.index !== entry.index || g.index.version !== entry.indexVersion || g.attributes.position.version !== entry.version) {
      lods.delete(g);
      entry.dead = true;
      return null;
    }
    return entry.chunks ? entry : null;
  }
  // Time-sliced so that preparing the terrain never causes a long frame.
  function pump() {
    if (pumping) return;
    pumping = true;
    globalThis.__eteSimplifier.ready.then(function step() {
      const start = performance.now();
      while (jobs.length && performance.now() - start < 7) {
        try {
          if (jobs[0].next().done) jobs.shift();
        } catch (error) {
          console.warn("Level of detail skipped for one mesh", error);
          jobs.shift();
        }
      }
      stats.lodPending = jobs.length;
      if (jobs.length) setTimeout(step, 12);
      else pumping = false;
    });
  }
  function* buildLod(entry) {
    const simplifier = globalThis.__eteSimplifier;
    const { geometry } = entry;
    const source = geometry.index.array, P = geometry.attributes.position.array;
    const colour = geometry.attributes.color;
    const C = colour && colour.array instanceof Float32Array && !colour.isInterleavedBufferAttribute ? colour : null;
    const count = source.length / 3;
    // Median split along the longest side until every chunk is small enough.
    const centre = new Float32Array(count * 3), order = new Uint32Array(count);
    for (let t = 0; t < count; t++) {
      order[t] = t;
      for (let k = 0; k < 3; k++) centre[t * 3 + k] = (P[source[t * 3] * 3 + k] + P[source[t * 3 + 1] * 3 + k] + P[source[t * 3 + 2] * 3 + k]) / 3;
    }
    yield;
    const ranges = [], stack = [[0, count]];
    while (stack.length) {
      const [from, to] = stack.pop();
      if (to - from <= CHUNK * 1.4) {
        ranges.push([from, to]);
        continue;
      }
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = from; i < to; i++)
        for (let k = 0; k < 3; k++) {
          const v = centre[order[i] * 3 + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      let axis = 0;
      for (let k = 1; k < 3; k++) if (max[k] - min[k] > max[axis] - min[axis]) axis = k;
      const mid = (from + to) >> 1;
      let lo = from, hi = to - 1;
      while (lo < hi) {
        const pivot = centre[order[(lo + hi) >> 1] * 3 + axis];
        let i = lo, j = hi;
        while (i <= j) {
          while (centre[order[i] * 3 + axis] < pivot) i++;
          while (centre[order[j] * 3 + axis] > pivot) j--;
          if (i <= j) {
            const t = order[i];
            order[i++] = order[j];
            order[j--] = t;
          }
        }
        if (mid <= j) hi = j;
        else if (mid >= i) lo = i;
        else break;
      }
      stack.push([from, mid], [mid, to]);
      yield;
    }
    const chunks = [];
    const local = new Int32Array(P.length / 3).fill(-1);
    for (const [from, to] of ranges) {
      const full = new Uint32Array((to - from) * 3), small = new Uint32Array(full.length), global = [];
      for (let i = from, n = 0; i < to; i++)
        for (let k = 0; k < 3; k++, n++) {
          const v = source[order[i] * 3 + k];
          if (local[v] < 0) (local[v] = global.length), global.push(v);
          full[n] = v;
          small[n] = local[v];
        }
      const positions = new Float32Array(global.length * 3), colours = new Float32Array(global.length * 3);
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      global.forEach((v, i) => {
        local[v] = -1;
        for (let k = 0; k < 3; k++) {
          const x = (positions[i * 3 + k] = P[v * 3 + k]);
          if (x < min[k]) min[k] = x;
          if (x > max[k]) max[k] = x;
          if (C) colours[i * 3 + k] = C.array[v * C.itemSize + k];
        }
      });
      const center = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
      const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
      const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
      // Full detail is only materialised if the camera really gets that close (see
      // fullDetail): until then a chunk remembers its triangles as one number each.
      const chunk = { center, radius, triangles: order.slice(from, to), levels: [{ error: 0, geometry: null, count: full.length }] };
      yield;
      // Neighbouring chunks keep identical borders; a lone mesh may simplify freely.
      const flags = ranges.length > 1 ? ["LockBorder"] : ["Prune"];
      for (const target of [0.0015, 0.012]) {
        const [result, error] = C
          ? simplifier.simplifyWithAttributes(small, positions, 3, colours, 3, [0.4, 0.4, 0.4], null, 0, target, flags)
          : simplifier.simplify(small, positions, 3, 0, target, flags);
        const previous = chunk.levels[chunk.levels.length - 1];
        if (result.length && result.length < previous.count * 0.7) {
          const indices = new Uint32Array(result.length);
          for (let i = 0; i < result.length; i++) indices[i] = global[result[i]];
          stats.lodMB += (indices.length * 4) / 1e6;
          chunk.levels.push({ error: Math.max(error, target * 0.15) * extent, geometry: makeChunk(geometry, indices, center, radius), count: indices.length });
        }
        yield;
      }
      chunks.push(chunk);
    }
    if (!entry.dead) {
      entry.chunks = chunks;
      stats.lodMeshes++;
    }
  }
  // Chunks share the source vertex buffers; only the index buffer is new.
  function makeChunk(source, indices, center, radius) {
    const g = new three.Geometry();
    for (const name in source.attributes) g.setAttribute(name, source.attributes[name]);
    g.setIndex(new three.Attribute(indices, 1));
    g.computeBoundingSphere = () => {};
    const Sphere = source.boundingSphere || (source.computeBoundingSphere(), source.boundingSphere);
    g.boundingSphere = Sphere.clone();
    g.boundingSphere.center.set(center[0], center[1], center[2]);
    g.boundingSphere.radius = radius;
    return g;
  }
  function fullDetail(entry, chunk) {
    const source = entry.index.array, indices = new Uint32Array(chunk.triangles.length * 3);
    chunk.triangles.forEach((t, i) => {
      for (let k = 0; k < 3; k++) indices[i * 3 + k] = source[t * 3 + k];
    });
    return makeChunk(entry.geometry, indices, chunk.center, chunk.radius);
  }
  function chunkMesh(entry, object, i, level) {
    let list = entry.meshes.get(object);
    if (!list) entry.meshes.set(object, (list = entry.chunks.map(() => [])));
    let mesh = list[i][level];
    if (!mesh) {
      const chunk = entry.chunks[i];
      const data = chunk.levels[level];
      data.geometry ||= fullDetail(entry, chunk);
      mesh = list[i][level] = new three.Mesh(data.geometry, object.material);
      mesh.name = object.name;
      mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
      mesh.matrixWorld = object.matrixWorld;
      mesh.userData = object.userData;
    }
    return mesh;
  }
  // Side planes of the view, in world space: enough to reject everything off screen.
  const planes = new Float64Array(16);
  let lens = 1, eye = null, view = null, far = 0;
  function aim(camera) {
    const p = camera.projectionMatrix.elements, v = camera.matrixWorldInverse.elements;
    const row = (r, c) => p[r] * v[c * 4] + p[r + 4] * v[c * 4 + 1] + p[r + 8] * v[c * 4 + 2] + p[r + 12] * v[c * 4 + 3];
    for (let i = 0; i < 4; i++) {
      const axis = i >> 1, sign = i & 1 ? -1 : 1;
      const n = [0, 1, 2, 3].map((c) => row(3, c) + sign * row(axis, c));
      const length = Math.hypot(n[0], n[1], n[2]) || 1;
      for (let c = 0; c < 4; c++) planes[i * 4 + c] = n[c] / length;
    }
    eye = camera.matrixWorld.elements;
    view = v;
    far = camera.far;
    lens = p[5] * renderer.domElement.height * 0.5;
  }
  function inView(x, y, z, r) {
    for (let i = 0; i < 16; i += 4) if (planes[i] * x + planes[i + 1] * y + planes[i + 2] * z + planes[i + 3] < -r) return false;
    return -(view[2] * x + view[6] * y + view[10] * z + view[14]) - r <= far;
  }
  function drawLod(original, entry, object, scene, camera, material, rest) {
    const e = object.matrixWorld.elements;
    const scale = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
    for (let i = 0; i < entry.chunks.length; i++) {
      const chunk = entry.chunks[i], [cx, cy, cz] = chunk.center;
      const x = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
      const y = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
      const z = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
      const radius = chunk.radius * scale * 1.02 + 0.3; // room for swaying leaves
      if (object.frustumCulled && !inView(x, y, z, radius)) {
        saved += chunk.levels[0].count / 3;
        continue;
      }
      const distance = Math.max(camera.near, Math.hypot(x - eye[12], y - eye[13], z - eye[14]) - radius);
      let level = 0;
      while (level + 1 < chunk.levels.length && (chunk.levels[level + 1].error * scale * lens) / distance <= lodPixels) level++;
      saved += (chunk.levels[0].count - chunk.levels[level].count) / 3;
      const mesh = chunkMesh(entry, object, i, level);
      mesh.material = material;
      mesh.receiveShadow = object.receiveShadow;
      mesh.layers.mask = object.layers.mask;
      active = mesh;
      original.call(this, mesh, scene, camera, mesh.geometry, material, null, ...rest);
    }
  }
  // Grass is decoration: far away, fewer blades cover the same few pixels.
  function lawnShare(object, geometry) {
    if (!/lawn|grass|flower/i.test(object.name)) return 1;
    if (!object.boundingSphere) object.computeBoundingSphere();
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const c = object.boundingSphere.center, e = object.matrixWorld.elements;
    const distance = Math.hypot(
      e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12] - eye[12],
      e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13] - eye[13],
      e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14] - eye[14],
    ) - object.boundingSphere.radius;
    if (distance <= 2) return 1;
    const size = (geometry.boundingSphere.radius * lens) / distance;
    return Math.max(0, Math.min(1, (size - lodPixels) / (lodPixels * 5)));
  }
  function chooseTier() {
    const quality = lane.quality;
    const scale = quality?.on ? quality.level.values.scale : 75;
    const tier = scale >= 85 ? 0 : scale >= 70 ? 1 : scale >= 50 ? 2 : 3;
    [minPixels, lodPixels] = TIERS[tier];
  }

  /* ------------------------------------------------------------ per-frame work */
  function build(scene) {
    reset();
    three = findClasses(scene);
    if (!three) return;
    builtScene = scene;
    makeZones(scene);
    if (BATCHING) planBatches(scene);
    rebuildAt = BATCHING ? performance.now() + 10000 : Infinity;
  }
  function reset() {
    batches.forEach(dropBatch);
    batches = [];
    buildQueue = [];
    warmQueue = [];
    restoreWarm();
    if (proxyGroup) {
      proxyGroup.parent?.remove(proxyGroup);
      for (const box of proxyGroup.children) box.geometry.dispose();
    }
    proxyGroup = null;
    zones = [];
    memberOf = new WeakMap();
    zoneOf = new WeakMap();
    proxyOf = new WeakMap();
    builtScene = null;
    stats.occluded = stats.merged = stats.tiny = stats.unloaded = stats.batches = stats.zones = 0;
  }
  function restoreWarm() {
    if (warmed) for (const m of warmed) m.frustumCulled = true;
    warmed = null;
  }
  function beforeFrame(scene, camera) {
    const now = performance.now();
    if (builtScene !== scene) build(scene);
    if (!builtScene) return;
    serial++;
    chooseTier();
    aim(camera);
    stats.lodSaved = Math.round(saved);
    saved = 0;
    admit = STREAM_PER_FRAME;
    stats.occluded = frame.occluded;
    stats.merged = frame.merged;
    stats.tiny = frame.tiny;
    frame.occluded = frame.merged = frame.tiny = 0;

    let invalid = false;
    for (const batch of batches) if (!validate(batch, scene)) (dropBatch(batch), (invalid = true));
    if (invalid) {
      batches = batches.filter((b) => b.alive);
      rebuildAt = now + 2500;
    }
    if (now > rebuildAt && !buildQueue.length) {
      rebuildAt = now + 10000; // also picks up objects that have appeared since
      planBatches(scene);
    }
    // At most ~3 ms of merging per frame.
    while (buildQueue.length && performance.now() - now < 3) buildBatch(buildQueue.pop());

    let unloaded = 0;
    for (const zone of zones) {
      if (zone.proxy) {
        // No fresh answer (off screen) or standing right beside it: show it.
        if (zone.seen < serial - 2 || cameraNear(zone, camera)) (zone.hidden = false), (zone.streak = 0);
      }
      const { min, max } = zone.box;
      sphere.x = (min[0] + max[0]) / 2;
      sphere.y = (min[1] + max[1]) / 2;
      sphere.z = (min[2] + max[2]) / 2;
      sphere.r = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
      const px = pixels(sphere, camera);
      if (px < 1.5) {
        if (!zone.far) zone.far = now;
        else if (!zone.unloaded && now - zone.far > UNLOAD_AFTER) {
          for (const m of zone.meshes) m.geometry.dispose(); // CPU copy stays; re-uploads on demand
          zone.unloaded = true;
          zone.streaming = 0;
        }
      } else if (px > 2.5) zone.far = 0;
      if (zone.unloaded && !zone.far) {
        zone.streaming += STREAM_PER_FRAME;
        if (zone.streaming >= zone.meshes.length) zone.unloaded = false;
      }
      if (zone.unloaded) unloaded++;
    }
    stats.unloaded = unloaded;
    stats.batches = batches.length;
    stats.zones = zones.length;

    restoreWarm();
    if (warmQueue.length && now > nextWarm) {
      nextWarm = now + 350;
      const zone = warmQueue.pop();
      warmed = zone.meshes.filter((m) => m.frustumCulled);
      for (const m of warmed) m.frustumCulled = false;
    }
  }

  // The game draws its main pass through its own render function, so the filter is
  // wrapped around whichever function is active instead of replacing it.
  let active = null; // the object currently being filtered (guards double wrapping)
  const wrappers = new WeakMap(), ours = new WeakSet();
  function wrap(fn) {
    if (typeof fn !== "function" || ours.has(fn)) return fn;
    let w = wrappers.get(fn);
    if (!w) {
      w = function (object, ...args) {
        if (active === object) return fn.call(this, object, ...args);
        const previous = active;
        active = object;
        try {
          return filter.call(this, fn, object, ...args);
        } finally {
          active = previous;
        }
      };
      wrappers.set(fn, w);
      ours.add(w);
    }
    return w;
  }
  function filter(original, object, scene, camera, geometry, material, group, ...rest) {
    const probe = proxyOf.get(object);
    if (!enabled || !lane || camera !== lane.camera || scene !== builtScene) {
      if (probe) return; // probes exist only for the main view
      return original.call(this, object, scene, camera, geometry, material, group, ...rest);
    }
    if (probe) {
      const covered = this.isOccluded(object) === true;
      probe.streak = covered ? probe.streak + 1 : 0;
      probe.hidden = probe.streak >= 3 && !cameraNear(probe, camera);
      probe.seen = serial;
      return original.call(this, object, scene, camera, geometry, material, group, ...rest);
    }
    const zone = zoneOf.get(object);
    if (zone) {
      // Something that moved may have left its zone's box, so it is always drawn.
      const at = home.get(object), e = object.matrixWorld.elements;
      if (zone.hidden && at[0] === e[12] && at[1] === e[13] && at[2] === e[14]) return void frame.occluded++;
      if (zone.unloaded && (zone.far || zone.meshes.indexOf(object) >= zone.streaming)) return void frame.tiny++;
    }
    const batch = memberOf.get(object);
    if (batch && material === object.material) {
      if (batch.drawn === serial) return void frame.merged++;
      batch.drawn = serial;
      active = batch.mesh;
      return original.call(this, batch.mesh, scene, camera, batch.mesh.geometry, material, null, ...rest);
    }
    if (object.isInstancedMesh && builtScene === scene) {
      const share = lawnShare(object, geometry);
      if (share < 1) {
        const all = object.count, some = Math.floor(all * share);
        saved += ((all - some) * (geometry.index?.count || geometry.attributes.position.count)) / 3;
        if (!some) return;
        object.count = some;
        try {
          return original.call(this, object, scene, camera, geometry, material, group, ...rest);
        } finally {
          object.count = all;
        }
      }
    }
    if (object.isMesh && !object.isInstancedMesh && !object.isSkinnedMesh && object.frustumCulled && geometry.boundingSphere && builtScene === scene) {
      if (pixels(worldSphere(object, sphere), camera) < minPixels) return void frame.tiny++;
    }
    if (object.isMesh && !group && builtScene === scene && geometry === object.geometry) {
      const entry = lodEntry(object);
      if (entry) return void drawLod.call(this, original, entry, object, scene, camera, material, rest);
    }
    return original.call(this, object, scene, camera, geometry, material, group, ...rest);
  }

  /* ------------------------------------------------------------ installation */
  let frames = 0, since = performance.now();
  function meter() {
    frames++;
    const now = performance.now();
    if (now - since >= 1000) {
      stats.fps = Math.round((frames * 10000) / (now - since)) / 10;
      frames = 0;
      since = now;
    }
  }
  function install() {
    if (!window.lane?.ready || !window.lane.renderer) return setTimeout(install, 500);
    lane = window.lane;
    renderer = lane.renderer;
    renderer.renderObject = wrap(renderer.renderObject);
    const setFunction = renderer.setRenderObjectFunction;
    renderer.setRenderObjectFunction = function (fn) {
      return setFunction.call(this, wrap(fn));
    };
    originalRender = renderer.render;
    renderer.render = function (scene, camera) {
      const main = camera === lane.camera && scene === lane.scene;
      if (main) {
        meter();
        if (enabled) {
          try {
            beforeFrame(scene, camera);
          } catch (error) {
            console.warn("Optimization switched off for this session", error);
            enabled = false;
            reset();
            paint();
          }
        }
      }
      const result = originalRender.call(this, scene, camera);
      if (main) stats.drawCalls = renderer.info.render.drawCalls;
      return result;
    };
  }

  function set(on) {
    enabled = !!on;
    try {
      localStorage.setItem(STORE, enabled ? "on" : "off");
    } catch {}
    if (!enabled && lane) reset();
    paint();
  }

  /* ------------------------------------------------------------ the button in the settings */
  const ICON =
    '<svg class="symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 17 4-5"/><path d="M4 17h2M18 17h2M12 9v1M6.300 11.300l.8.8"/></svg>';
  function makeButton(id) {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.className = "ete-optimize";
    b.innerHTML = `${ICON}<span>Optimization</span><b></b>`;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      set(!enabled);
    });
    for (const type of ["keydown", "keyup"])
      b.addEventListener(type, (e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation());
    return b;
  }
  function paint() {
    for (const b of document.querySelectorAll(".ete-optimize")) {
      b.setAttribute("aria-pressed", enabled);
      const state = b.querySelector("b");
      const text = enabled ? "On" : "Off";
      if (state.dataset.state !== text) {
        state.dataset.state = text;
        state.textContent = text;
      }
    }
  }
  function integrate() {
    let added = false;
    const body = document.querySelector("#graphicsPanel .graphicsBody");
    if (body && !document.getElementById("ete-optimizeGraphics")) {
      const row = document.createElement("div");
      row.className = "ete-optimizeRow";
      const info = document.createElement("p");
      info.className = "ete-optimizeInfo";
      info.innerHTML = '<span>FPS</span> <output data-stat="fps">–</output> · <span>Draw calls</span> <output data-stat="drawCalls">–</output>';
      row.append(makeButton("ete-optimizeGraphics"), info);
      body.prepend(row);
      added = true;
    }
    const controls = document.querySelector("#dialog .pauseOptions #controls");
    if (controls && !document.getElementById("ete-optimizePause")) {
      controls.after(makeButton("ete-optimizePause"));
      added = true;
    }
    if (added) paint();
  }
  // Refreshes the read-out only while the graphics panel is on screen.
  setInterval(() => {
    const panel = document.getElementById("graphicsPanel");
    if (!panel?.open) return;
    for (const out of panel.querySelectorAll("output[data-stat]")) out.textContent = stats[out.dataset.stat] || "–";
  }, 1000);

  new MutationObserver((records) => {
    if (records.some((r) => r.addedNodes.length)) integrate();
  }).observe(document.documentElement, { childList: true, subtree: true });

  globalThis.__eteOptimize = { set, stats, get enabled() { return enabled; } };
  install();
})();
