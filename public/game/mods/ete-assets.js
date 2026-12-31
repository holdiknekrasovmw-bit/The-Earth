/* Resilient loading for Eat the Earth. Loaded before any other script.
   - every request for assets/ is retried with back-off and must arrive complete;
   - a broken <img> is re-fetched and restored instead of staying empty;
   - interface pictures are fetched ahead of time and kept for recovery. */
(() => {
  "use strict";
  const UI_IMAGES = ["assets/art-00e443599f0bd2cc57ff.jpg", "assets/art-02f34cbcec3387997b13.webp", "assets/art-099dceec95271f8e99db.jpg", "assets/art-09d30235590ddf3977bf.webp", "assets/art-0f8451a05c79e23c3eb0.webp", "assets/art-123c6d8c8bcce6fc1b9c.jpg", "assets/art-1330f07c51ccead498c6.webp", "assets/art-162dfbb321ba4a93db21.png", "assets/art-1acad2f4f421e865e48c.webp", "assets/art-1e4091aeeea6c3329a0c.webp", "assets/art-1e54abb723ec00fb8337.webp", "assets/art-1f01cfb99d5414ef3f98.webp", "assets/art-207eec0caf7464a89291.webp", "assets/art-20f5298927ec9587ab27.jpg", "assets/art-212baa42e216c2d046ad.webp", "assets/art-28ce5ddf4323cb41de8b.png", "assets/art-2a03ad0c98db7e9610b6.webp", "assets/art-2be3ba05ce19ca111d67.webp", "assets/art-2d4be3795e7401dabf5c.webp", "assets/art-3c670560d4b0a8212a5f.jpg", "assets/art-46baf819afcfbfb35b5c.webp", "assets/art-46d67e726c087913a37b.jpg", "assets/art-4b078219bfef1ae1d144.png", "assets/art-4f41f613fb2ce5507667.jpg", "assets/art-5042504ca9835c0d3ba3.webp", "assets/art-58a0465883a52f2de720.png", "assets/art-5b8b28be33048ab9e57b.jpg", "assets/art-5b9797e6cc1085e369c1.jpg", "assets/art-664f6994516e8462b10c.png", "assets/art-6ae116a67dbc34e2bae2.jpg", "assets/art-6b42f959228c7a713cfa.png", "assets/art-72d3aef45519cdd8d1f2.jpg", "assets/art-74f7101ad1c155c4621c.webp", "assets/art-78175c42d4fe918e4562.png", "assets/art-7a69c420c4545497a4c7.jpg", "assets/art-8acfb8a5d8728a2488fe.jpg", "assets/art-8cc641b13fbf0d45b4fd.png", "assets/art-8cddc2c762c907ee2073.jpg", "assets/art-910c637210a13398340d.jpg", "assets/art-92d8868d8870225457fa.png", "assets/art-9314e865afb089b70535.png", "assets/art-99a6ebd24cdb9c090245.webp", "assets/art-a2b9ae1eb6e8912fc11f.jpg", "assets/art-a98795c464a0a9296873.webp", "assets/art-ac443036550760fca283.png", "assets/art-ad79248e8cf2af3e22a0.png", "assets/art-ad89cbb418d34c1b8d61.png", "assets/art-ae5334150713d8ff5fd2.webp", "assets/art-afb1b7d33dd75fd411fc.jpg", "assets/art-b7e8478210298b46f153.webp", "assets/art-bb78956811ce4778144a.webp", "assets/art-c521b6a58eff5611511f.png", "assets/art-c6084977734df2238553.webp", "assets/art-cdf75ad57b4971408231.jpg", "assets/art-dc65a75da642adbe1375.webp", "assets/art-dc755255b46fce6e49e7.jpg", "assets/art-e5922091ec1b8e3b0e24.webp", "assets/art-e8e2130cb4b811e0db85.jpg", "assets/art-e942f9f5b4a9d93218af.webp", "assets/art-f0d1f374cd1e771486dc.webp", "assets/art-f4485325d41b53cca87c.png", "assets/art-f8e6155dfdf32bda2497.png", "assets/art-fcc3f1bf1fe74185ec74.webp"];
  const ASSET = /(^|\/)assets\/[^?#]+\.\w+/;
  const IMAGE = /\.(png|jpe?g|webp)(?=$|[?#])/i;
  const DELAYS = [300, 900, 2000, 4000];
  const stats = { preloaded: 0, retried: 0, repaired: 0, failed: [] };
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const online = () =>
    navigator.onLine !== false
      ? Promise.resolve()
      : Promise.race([new Promise((done) => addEventListener("online", done, { once: true })), sleep(15000)]);

  async function load(input, init = {}) {
    const url = typeof input === "string" ? input : input?.url || String(input);
    if (!ASSET.test(url) || (init.method && init.method !== "GET")) return nativeFetch(input, init);
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await nativeFetch(input, attempt ? { ...init, cache: "reload" } : init);
        if (!response.ok) throw Error("HTTP " + response.status);
        // Reading the whole body here turns a cut-off download into a retry.
        const body = await response.arrayBuffer();
        if (!body.byteLength) throw Error("Empty file");
        const type = response.headers.get("content-type");
        return new Response(body, { status: 200, headers: type ? { "content-type": type } : {} });
      } catch (error) {
        if (init.signal?.aborted || attempt >= DELAYS.length) {
          if (!init.signal?.aborted) stats.failed.push(url);
          throw error;
        }
        stats.retried++;
        await sleep(DELAYS[attempt]);
        await online();
      }
    }
  }
  globalThis.fetch = load;

  /* ------------------------------------------------------------ images */
  const kept = new Map(); // absolute url -> promise of a blob: url
  const absolute = (url) => new URL(url, document.baseURI).href;
  function keep(url, priority) {
    const key = absolute(url);
    let entry = kept.get(key);
    if (!entry) {
      entry = load(url, { cache: "force-cache", priority })
        .then((r) => r.blob())
        .then((blob) => URL.createObjectURL(blob.type.startsWith("image/") ? blob : new Blob([blob], { type: mime(url) })));
      kept.set(key, entry);
      entry.catch(() => kept.delete(key));
    }
    return entry;
  }
  const mime = (url) => "image/" + (/\.png/i.test(url) ? "png" : /\.webp/i.test(url) ? "webp" : "jpeg");

  const state = new WeakMap(); // img -> { url, tries }
  async function repair(img) {
    const src = img.getAttribute("src") || "";
    let s = state.get(img);
    if (ASSET.test(src) && IMAGE.test(src)) {
      if (!s || s.url !== src) state.set(img, (s = { url: src, tries: 0, blob: "" }));
    } else if (!s || src !== s.blob) return;
    if (s.busy || s.tries >= 4) return;
    s.busy = true;
    try {
      // A copy that could not be decoded must not be handed out again.
      if (s.tries++) {
        kept.delete(absolute(s.url));
        await sleep(DELAYS[s.tries - 1]);
      }
      const blob = await keep(s.url);
      // The game may have given this element another picture in the meantime.
      const now = img.getAttribute("src");
      if (now === s.url || now === s.blob) {
        s.blob = blob;
        img.removeAttribute("src");
        img.src = blob;
        stats.repaired++;
      }
    } catch {
      s.tries = 4; // fetch() already retried; wait for "online" or a return to the tab
    } finally {
      s.busy = false;
    }
  }
  // <img> created from markup reports here…
  document.addEventListener("error", (e) => e.target instanceof HTMLImageElement && repair(e.target), true);
  // …and images created from script (which may never join the page) are hooked on assignment.
  const native = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  const hooked = new WeakSet();
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...native,
    set(value) {
      if (!hooked.has(this)) {
        hooked.add(this);
        this.addEventListener("error", () => !this.isConnected && repair(this));
      }
      native.set.call(this, value);
    },
  });
  function sweep() {
    for (const img of document.images) {
      if (!img.complete || img.naturalWidth || !img.getAttribute("src")) continue;
      const s = state.get(img);
      if (s) s.tries = 0;
      repair(img);
    }
  }
  addEventListener("online", sweep);
  document.addEventListener("visibilitychange", () => !document.hidden && sweep());
  addEventListener("pageshow", sweep);

  async function preload() {
    const queue = UI_IMAGES.slice();
    const worker = async () => {
      for (let url; (url = queue.shift()); ) {
        try {
          await keep(url, "low");
          stats.preloaded++;
        } catch {}
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    sweep();
  }
  addEventListener("load", () => setTimeout(preload, 1500), { once: true });

  globalThis.__eteAssets = { stats, total: UI_IMAGES.length, sweep };
})();
