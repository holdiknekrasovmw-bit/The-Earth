/* "Optimization" switch for Eat the Earth.

   Only the player's main camera is affected. Shadow, reflection and hand cameras
   always see the original scene, and the game's meshes are never edited, so
   lighting, shadows, eating and collisions work exactly as before.

   1. Occlusion culling  – GPU queries on bounding boxes of houses, cars, fences…
   2. Static batching    – still meshes that share a material become one draw call.
   3. Distance streaming – sub-pixel objects are not drawn; zones that stay that way
                           release their GPU buffers and come back a few per frame.
   4. Warm-up            – shaders and buffers are prepared one zone at a time, so
                           turning around does not stall on first sight.            */
(() => {
  "use strict";
  const STORE = "earth-cake.optimize.v1";
  const MIN_PIXELS = 0.6; // projected radius, in drawing-buffer pixels
  const CELL = 60; // batching cell, world units
  const UNLOAD_AFTER = 20000; // ms
  const STREAM_PER_FRAME = 3;

  let enabled = false;
  try {
    enabled = localStorage.getItem(STORE) === "on";
  } catch {}

  const stats = { fps: 0, drawCalls: 0, occluded: 0, merged: 0, tiny: 0, unloaded: 0, batches: 0, zones: 0 };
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

  /* ------------------------------------------------------------ per-frame work */
  function build(scene) {
    reset();
    three = findClasses(scene);
    if (!three) return;
    builtScene = scene;
    makeZones(scene);
    planBatches(scene);
    rebuildAt = performance.now() + 10000;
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
    if (object.isMesh && !object.isInstancedMesh && !object.isSkinnedMesh && object.frustumCulled && geometry.boundingSphere && builtScene === scene) {
      if (pixels(worldSphere(object, sphere), camera) < MIN_PIXELS) return void frame.tiny++;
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
