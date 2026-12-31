/* Controls, key rebinding, language menu and touch buttons for Eat the Earth.
   Loaded before the game so its key listener runs first. */
(() => {
  "use strict";
  const STORE = "earth-cake.controls.v1";

  // [id, default physical key, label]. The game itself only ever sees the default codes.
  const ACTIONS = [
    ["forward", "KeyW", "Move forward"],
    ["back", "KeyS", "Move back"],
    ["left", "KeyA", "Move left"],
    ["right", "KeyD", "Move right"],
    ["run", "ShiftLeft", "Run"],
    ["jump", "Space", "Jump"],
    ["crouch", "KeyC", "Crouch"],
    ["eat", "KeyE", "Scoop and eat"],
    ["forks", "KeyF", "Fork menu"],
    ["next", "KeyQ", "Next fork"],
    ["undo", "KeyZ", "Undo scoop"],
    ["map", "KeyG", "World map"],
    ["book", "KeyB", "Flavor book"],
    ["upgrades", "KeyU", "Upgrades"],
    ["chars", "KeyP", "Characters"],
    ["mute", "KeyM", "Mute sound"],
    ["hints", "KeyH", "Show hints"],
    ["pause", "Escape", "Pause"],
    ...Array.from({ length: 10 }, (_, i) => ["tool" + (i + 1), "Digit" + ((i + 1) % 10), "Tool", i + 1]),
  ];
  const DEFAULTS = Object.fromEntries(ACTIONS.map(([id, code]) => [id, code]));
  const DEFAULT_CODES = new Set(Object.values(DEFAULTS));

  const coarse =
    matchMedia("(pointer: coarse)").matches ||
    /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

  const fresh = () => ({ mode: null, binds: { ...DEFAULTS }, size: 1, opacity: 0.9, layout: { land: {}, port: {} } });
  const settings = fresh();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
    if (saved.mode === "touch" || saved.mode === "keys") settings.mode = saved.mode;
    for (const [id] of ACTIONS) {
      const code = saved.binds?.[id];
      if (typeof code === "string") settings.binds[id] = code;
    }
    if (saved.size >= 0.7 && saved.size <= 1.5) settings.size = saved.size;
    if (saved.opacity >= 0.4 && saved.opacity <= 1) settings.opacity = saved.opacity;
    for (const o of ["land", "port"]) Object.assign(settings.layout[o], saved.layout?.[o]);
  } catch {}
  const save = () => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {}
  };
  const isTouch = () => (settings.mode ? settings.mode === "touch" : coarse);

  /* ------------------------------------------------------------ icons */
  const svg = (body) =>
    `<svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICON = {
    fork: svg('<path d="M10 4v8a6 6 0 0 0 12 0V4M16 4v8M16 18v10"/>'),
    eat: svg('<path d="M6 13c0 8 4.500 13 10 13s10-5 10-13Z" fill="currentColor" fill-opacity=".28"/><path d="M6 13h20M21 12l6-8M10 13c0-4 3-7 6-7s5 3 5 7"/>'),
    jump: svg('<path d="M16 19V5M9 11l7-7 7 7M7 27c5-4 13-4 18 0"/>'),
    crouch: svg('<path d="M16 4v14M9 12l7 7 7-7M6 27h20"/>'),
    run: svg('<path d="M5 8l9 8-9 8M16 8l9 8-9 8"/>'),
    next: svg('<path d="M26 14a10 10 0 0 0-19-2M6 18a10 10 0 0 0 19 2M7 5v7h7M25 27v-7h-7"/>'),
    undo: svg('<path d="M11 6l-6 7 6 7M5 13h13a8 8 0 0 1 0 16h-5"/>'),
    map: svg('<circle cx="16" cy="16" r="12"/><ellipse cx="16" cy="16" rx="5" ry="12"/><path d="M4 16h24"/>'),
    globe: svg('<circle cx="16" cy="16" r="12"/><ellipse cx="16" cy="16" rx="5.500" ry="12"/><path d="M5 11h22M5 21h22"/>'),
    pad: svg('<path d="M9 9h14a7 7 0 0 1 7 8l-1 6c-1 4-5 3-8-2H11c-3 5-7 6-8 2l-1-6a7 7 0 0 1 7-8Z"/><path d="M9 13v6M6 16h6"/><circle cx="22" cy="14" r=".8"/><circle cx="25" cy="17" r=".8"/>'),
    phone: svg('<rect x="9" y="3" width="14" height="26" rx="3.500"/><path d="M14 25h4"/>'),
    keys: svg('<rect x="3" y="8" width="26" height="17" rx="3"/><path d="M8 13h1M13 13h1M18 13h1M23 13h1M10 20h12"/>'),
    close: svg('<path d="M8 8l16 16M24 8L8 24"/>'),
    check: svg('<path d="M6 17l7 7 13-15"/>'),
    full: svg('<path d="M5 12V7a2 2 0 0 1 2-2h5M20 5h5a2 2 0 0 1 2 2v5M27 20v5a2 2 0 0 1-2 2h-5M12 27H7a2 2 0 0 1-2-2v-5"/>'),
    windowed: svg('<path d="M12 5v5a2 2 0 0 1-2 2H5M27 12h-5a2 2 0 0 1-2-2V5M20 27v-5a2 2 0 0 1 2-2h5M5 20h5a2 2 0 0 1 2 2v5"/>'),
  };

  const art = (body) =>
    `<svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="#3e2530" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const limbs = (d) => `<path d="${d}" stroke-width="3.2"/>`;
  const head = (x, y) => `<circle cx="${x}" cy="${y}" r="3.3" fill="#c8874a"/>`;
  const ART = {
    // fork and spoon
    forks: art('<path d="M5.5 3.5v7.2c0 2.4 1.4 4 3.1 4.6l-.6 11.4a2 2 0 0 0 4 0l-.6-11.4c1.7-.6 3.1-2.2 3.1-4.6V3.500" fill="#fffaf0"/><path d="M8.700 3.500v6.500M11.300 3.500v6.500"/><path d="M23 3c-3 0-5 3.200-5 7.200 0 2.900 1.500 4.700 3.400 5.400L20.800 27a2.200 2.200 0 0 0 4.400 0l-.6-11.400c1.9-.7 3.400-2.500 3.400-5.400C28 6.200 26 3 23 3Z" fill="#e9b978"/>'),
    // globe with caramel continents
    map: art('<circle cx="16" cy="16" r="12.500" fill="#fffaf0"/><path d="M8 7.500c3 .5 6-.5 7 1.500s-2 3-1 5-3 2.500-5 2-3.500 1-5.300 0C4 13 5.500 9.500 8 7.500ZM18 17c2.500-1.500 6-.5 6.500 1.500s-2 2.500-2.500 4.500-2 4-3.500 3-1-3.500-2-5 0-3 1.500-4ZM21 5.500c2.500 1 5 3.500 6 6-2 1-4.500 0-5-1.800s-2-2.700-1-4.200Z" fill="#d79a5a" stroke-width="1.3"/>'),
    // slice of layer cake with a cherry
    eat: art('<path d="M4 15.500 19 9l9 6.500v11H4Z" fill="#fffaf0"/><path d="M4 15.500h24" /><path d="M4 20h24v2.800H4Z" fill="#d79a5a" stroke-width="1.3"/><path d="M5 15.500c1 3 3.500 3 4.500.5 1 2.200 3.500 2.200 4.500-.5" fill="#e9b978" stroke-width="1.3"/><circle cx="19" cy="7.500" r="3" fill="#c4553f"/><path d="M19.500 4.500c.5-1.500 2-2.500 3.500-2.500"/>'),
    // the next utensil
    next: art('<path d="M4.500 5v6c0 2 1.1 3.3 2.500 3.800L6.500 26a1.800 1.800 0 0 0 3.600 0l-.5-11.200c1.400-.5 2.500-1.8 2.500-3.800V5" fill="#fffaf0"/><path d="M8.300 5v5.500"/><path d="M15 13h7V8.500l7.500 7.500-7.500 7.500V19h-7Z" fill="#e9b978"/>'),
    jump: art(head(16, 6.5) + limbs("M16 11.5v7M16 13l-6.500-4M16 13l6.500-4M16 18.500l-5 3 1 4M16 18.500l5 3-1 4") + '<path d="M8 29.500h16" stroke="#b07b4d" stroke-width="2.4"/>'),
    crouch: art(head(20, 9.5) + limbs("M17.5 14.5 12 20M16.500 16l7 2.500M12 20l8 2-3 5.500M12 20l-4 7.500") + '<path d="M5 29.500h22" stroke="#b07b4d" stroke-width="2.4"/>'),
    run: art(head(21, 6.5) + limbs("M18.500 11 15 19M18 12l-6 1-2 4M18 13l3 4 5 .5M15 19l6 3-1 7M15 19l-3 6-6 1") + '<path d="M3 8h7M2 12h5" stroke="#b07b4d" stroke-width="2.4"/>'),
    stick: art('<path d="m13 7 3-3 3 3M13 25l3 3 3-3M7 13l-3 3 3 3M25 13l3 3-3 3" stroke-width="2"/>'),
  };

  /* ------------------------------------------------------------ helpers */
  const el = (tag, cls, html) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (html != null) node.innerHTML = html;
    return node;
  };
  const button = (cls, html, onClick) => {
    const b = el("button", cls, html);
    b.type = "button";
    if (onClick) b.addEventListener("click", onClick);
    return b;
  };
  const NAMES = {
    Space: "SPACE", ShiftLeft: "SHIFT", ShiftRight: "R SHIFT", Escape: "ESC", Enter: "ENTER", Backspace: "⌫",
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Minus: "-", Equal: "=", BracketLeft: "[",
    BracketRight: "]", Semicolon: ";", Quote: "'", Backquote: "`", Backslash: "\\", Comma: ",", Period: ".",
    Slash: "/", IntlBackslash: "\\", Delete: "DEL", Insert: "INS", Home: "HOME", End: "END",
    PageUp: "PG UP", PageDown: "PG DN",
  };
  const keyName = (code) =>
    !code ? "—" : NAMES[code] || code.replace(/^Key|^Digit/, "").replace(/^Numpad/, "NUM ").toUpperCase();

  /* ------------------------------------------------------------ key translation */
  function translate(code) {
    if (code === "Escape") return code;
    for (const [id, def] of ACTIONS) if (settings.binds[id] === code) return def;
    // A default key that was moved elsewhere must no longer trigger its old action.
    if (DEFAULT_CODES.has(code)) return "Unbound";
    if (code === "ShiftRight" && settings.binds.run !== "ShiftLeft") return "Unbound";
    return code;
  }
  let capture = null; // { id, done(code) }
  function onKey(e) {
    if (e.__eteSynthetic) return;
    if (modal?.open) {
      // Nothing typed in our menus reaches the game.
      e.stopImmediatePropagation();
      if (e.type !== "keydown") return;
      if (capture) {
        e.preventDefault();
        if (!e.repeat) capture(e.code);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (!e.repeat) closeModal();
      }
      return;
    }
    const t = e.target;
    if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || e.ctrlKey || e.altKey || e.metaKey) return;
    const code = translate(e.code);
    if (code !== e.code) Object.defineProperty(e, "code", { configurable: true, get: () => code });
  }
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKey, true);

  /* ------------------------------------------------------------ modal shell */
  let modal, modalTitle, modalBody, onModalClose;
  let lastResize = 0;
  addEventListener("resize", () => (lastResize = performance.now()));
  // The world is frozen (last frame stays on screen) while covered by the ending film or our menus.
  globalThis.__eteSkipDraw = () =>
    !!globalThis.__eteCover || (!!modal?.open && performance.now() - lastResize > 700);

  function openModal(title, kind, render, closed) {
    if (!modal) {
      modal = el("dialog", "ete ete-modal");
      modal.addEventListener("cancel", (e) => {
        e.preventDefault();
        closeModal();
      });
      modal.addEventListener("click", (e) => e.target === modal && !editing && closeModal());
      // Keep clicks inside our menu away from the game's global handlers.
      for (const type of ["pointerdown", "pointerup", "wheel"]) modal.addEventListener(type, (e) => e.stopPropagation());
      document.body.append(modal);
    }
    onModalClose = closed;
    capture = null;
    modal.dataset.kind = kind;
    modal.setAttribute("aria-label", title);
    const sheet = el("div", "ete-sheet");
    const head = el("header");
    modalTitle = el("h2");
    modalTitle.textContent = title;
    const x = button("ete-close", ICON.close, () => closeModal());
    x.setAttribute("aria-label", "Close");
    head.append(modalTitle, x);
    modalBody = el("div", "ete-body");
    sheet.append(head, modalBody);
    modal.replaceChildren(sheet);
    render(modalBody);
    if (!modal.open) modal.showModal();
    (modal.querySelector("[autofocus]") || x).focus({ preventScroll: true });
  }
  function closeModal() {
    if (!modal?.open) return;
    if (editing) return stopEditing();
    capture = null;
    modal.close();
    onModalClose?.();
  }

  /* ------------------------------------------------------------ language menu */
  globalThis.__eteLanguage = (id, names, current, set) => {
    const trigger = button("ete ete-lang", `${ICON.globe}<b translate="no"></b>`);
    trigger.id = id;
    trigger.setAttribute("aria-label", "Language");
    trigger.setAttribute("aria-haspopup", "dialog");
    const label = () => (trigger.querySelector("b").textContent = names[current()]);
    label();
    trigger.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation());
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      openModal("Language", "lang", (body) => {
        const grid = el("div", "ete-langs");
        for (const [code, name] of Object.entries(names)) {
          const on = code === current();
          const item = button("ete-choice", `<span lang="${code}" translate="no">${name}</span>${on ? ICON.check : ""}`, () => {
            set(code);
            document.querySelectorAll(".ete-lang b").forEach((b) => (b.textContent = names[current()]));
            closeModal();
            trigger.focus({ preventScroll: true });
          });
          item.dataset.lang = code;
          item.setAttribute("aria-pressed", on);
          if (on) item.autofocus = true;
          grid.append(item);
        }
        body.append(grid);
      });
    });
    return trigger;
  };

  /* ------------------------------------------------------------ control settings */
  let tab = null;
  function openControls(next) {
    tab = next || (isTouch() ? "mode" : "keys");
    openModal("Control setup", "controls", renderControls);
  }
  function renderControls(body) {
    capture = null;
    body.replaceChildren();
    const tabs = el("nav", "ete-tabs");
    for (const [id, text, icon] of [
      ["mode", "Control type", ICON.pad],
      ["keys", "Keyboard", ICON.keys],
      ["touch", "Screen buttons", ICON.phone],
    ]) {
      const b = button("ete-tab", `${icon}<span>${text}</span>`, () => {
        tab = id;
        renderControls(body);
      });
      b.dataset.tab = id;
      b.setAttribute("aria-pressed", tab === id);
      tabs.append(b);
    }
    const page = el("div", "ete-page");
    body.append(tabs, page);
    ({ mode: modePage, keys: keysPage, touch: touchPage })[tab](page, () => renderControls(body));
    page.append(el("p", "ete-note", "Settings are saved automatically"));
  }
  function modePage(page, redraw) {
    const cards = el("div", "ete-modes");
    for (const [mode, title, text, icon] of [
      ["touch", "Touch controls", "For phones and tablets", ICON.phone],
      ["keys", "Keyboard and mouse", "For computers", ICON.keys],
    ]) {
      const on = (mode === "touch") === isTouch();
      const card = button("ete-choice ete-card", `${icon}<b>${title}</b><small>${text}</small>`, () => {
        settings.mode = mode;
        save();
        refresh();
        redraw();
      });
      card.dataset.mode = mode;
      card.setAttribute("aria-pressed", on);
      cards.append(card);
    }
    page.append(cards);
  }
  function keysPage(page, redraw) {
    const list = el("div", "ete-keys");
    const notice = el("div", "ete-notice");
    notice.hidden = true;
    notice.setAttribute("role", "alert");
    const used = {};
    for (const code of Object.values(settings.binds)) if (code) used[code] = (used[code] || 0) + 1;
    const rowText = (label, n) => `<span>${label}</span>${n ? ` <span translate="no">${n}</span>` : ""}`;
    const apply = () => {
      save();
      refreshKeycaps();
      const top = list.scrollTop;
      redraw();
      const again = modalBody.querySelector(".ete-keys");
      if (again) again.scrollTop = top;
    };
    for (const [id, , label, n] of ACTIONS) {
      const row = el("div", "ete-row", `<label>${rowText(label, n)}</label>`);
      const code = settings.binds[id];
      const key = button("ete-key", `<b translate="no">${keyName(code)}</b>`);
      key.dataset.action = id;
      if (!code || used[code] > 1) row.classList.add("conflict");
      key.addEventListener("click", () => {
        list.querySelectorAll(".ete-key.waiting").forEach((k) => (k.innerHTML = k.dataset.old));
        list.querySelectorAll(".waiting").forEach((k) => k.classList.remove("waiting"));
        notice.hidden = true;
        key.dataset.old = key.innerHTML;
        key.classList.add("waiting");
        key.innerHTML = "<span>Press a new key</span>";
        row.scrollIntoView({ block: "nearest" });
        const restore = () => {
          capture = null;
          key.classList.remove("waiting");
          key.innerHTML = key.dataset.old;
        };
        capture = (next) => {
          if (next === "Escape") {
            restore();
            notice.hidden = true;
            return;
          }
          if (!next || /^(Tab|Control|Alt|Meta|OS|F\d|ContextMenu|PrintScreen|NumLock|CapsLock|ScrollLock)/.test(next)) {
            notice.hidden = false;
            notice.innerHTML = "<span>This key cannot be assigned</span>";
            return;
          }
          const other = ACTIONS.find(([o]) => o !== id && settings.binds[o] === next);
          restore();
          if (!other) {
            settings.binds[id] = next;
            apply();
            return;
          }
          notice.hidden = false;
          notice.innerHTML = `<strong>Key already in use</strong>
            <p><kbd class="ete-kbd" translate="no">${keyName(next)}</kbd> <span>is assigned to</span> <b>${rowText(other[2], other[3])}</b></p>`;
          const actions = el("div", "ete-actions");
          const swap = button("ete-btn primary", "Swap keys", () => {
            const old = settings.binds[id];
            // Escape always stays reserved for pause, so it is never handed to another action.
            settings.binds[other[0]] = old === "Escape" ? "" : old;
            settings.binds[id] = next;
            apply();
          });
          swap.dataset.act = "swap";
          actions.append(swap, button("ete-btn", "Cancel", () => (notice.hidden = true)));
          notice.append(actions);
          swap.focus();
        };
      });
      row.append(key);
      list.append(row);
    }
    const foot = el("div", "ete-actions");
    const reset = button("ete-btn", "Restore defaults", () => {
      settings.binds = { ...DEFAULTS };
      apply();
    });
    reset.dataset.act = "reset-keys";
    foot.append(reset);
    page.append(notice, list, foot);
  }
  function touchPage(page, redraw) {
    const stepper = (label, key, min, max, step) => {
      const row = el("div", "ete-row", `<label><span>${label}</span></label>`);
      const box = el("div", "ete-step");
      const change = (d) => {
        settings[key] = Math.round(Math.min(max, Math.max(min, settings[key] + d)) * 100) / 100;
        save();
        refresh();
        redraw();
      };
      const minus = button("ete-key", "−", () => change(-step));
      const plus = button("ete-key", "+", () => change(step));
      minus.dataset.act = key + "-minus";
      plus.dataset.act = key + "-plus";
      box.append(minus, el("output", "", Math.round(settings[key] * 100) + "%"), plus);
      row.append(box);
      return row;
    };
    const foot = el("div", "ete-actions");
    const arrange = button("ete-btn primary", "Arrange buttons", startEditing);
    arrange.dataset.act = "arrange";
    foot.append(
      arrange,
      button("ete-btn", "Reset layout", () => {
        settings.layout = { land: {}, port: {} };
        settings.size = 1;
        settings.opacity = 0.9;
        save();
        refresh();
        redraw();
      }),
    );
    page.append(stepper("Button size", "size", 0.7, 1.5, 0.1), stepper("Opacity", "opacity", 0.4, 1, 0.1), foot);
  }

  /* ------------------------------------------------------------ touch buttons */
  // [id, label, art, diameter in button units]
  const BUTTONS = [
    ["stick", "Move", ART.stick, 2.1],
    ["run", "Run", ART.run, 1],
    ["eat", "Eat", ART.eat, 1.35],
    ["jump", "Jump", ART.jump, 1.08],
    ["crouch", "Crouch", ART.crouch, 1.08],
    ["forks", "Forks", ART.forks, 0.98],
    ["next", "Next", ART.next, 0.98],
    ["map", "World", ART.map, 0.98],
  ];
  // Three columns under the right thumb (two rows), movement under the left one.
  // Each spot is [side, centre from that side, centre from the bottom], in pixels.
  // Height taken by the game's own bottom row on the given elements.
  function rowHeight(ids) {
    let height = 0;
    for (const id of ids) {
      const r = document.getElementById(id)?.getBoundingClientRect();
      if (r?.height) height = Math.max(height, innerHeight - r.top);
    }
    return height;
  }
  function spots(unit, size, land, safeBottom) {
    const gap = Math.max(8, unit * 0.18);
    const margin = Math.max(10, unit * 0.22);
    const floor = land ? 56 : 68;
    const clear = (ids) => Math.max(floor, rowHeight(ids) - safeBottom + 8);
    const base = clear(["cookbook", "choose"]);
    const leftBase = clear(["utensils"]);
    const col1 = margin + size.eat / 2;
    const col2 = col1 + size.eat / 2 + gap + size.jump / 2;
    const col3 = col2 + size.jump / 2 + gap + size.crouch / 2;
    const row1 = base + size.eat / 2;
    const row2 = row1 + size.eat / 2 + gap + size.forks / 2;
    const stickX = margin + size.stick / 2;
    const stickY = leftBase + size.stick / 2;
    return {
      eat: ["r", col1, row1],
      jump: ["r", col2, row1],
      crouch: ["r", col3, row1],
      forks: ["r", col1, row2],
      next: ["r", col2, row2],
      map: ["r", col3, row2],
      stick: ["l", stickX, stickY],
      // Upright phones have no room beside the stick, so Run sits above it.
      run: land ? ["l", stickX + size.stick / 2 + gap + size.run / 2, stickY] : ["l", stickX, stickY + size.stick / 2 + gap + size.run / 2],
    };
  }
  const nodes = {};
  let layer, editing = false, running = false;
  const held = new Map(); // action id -> pointer id

  function send(type, code) {
    const key = code === "Space" ? " " : code.startsWith("Shift") ? "Shift" : code.slice(-1).toLowerCase();
    const e = new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true });
    e.__eteSynthetic = true;
    document.body.dispatchEvent(e);
  }
  const tap = (code) => (send("keydown", code), send("keyup", code));
  function setRun(on) {
    running = on;
    send(on ? "keydown" : "keyup", "ShiftLeft");
    nodes.run?.setAttribute("aria-pressed", on);
  }
  function press(id) {
    if (id === "eat") send("keydown", "KeyE");
    else if (id === "run") setRun(!running);
    else tap(DEFAULTS[id]);
  }
  function release(id) {
    if (!held.has(id)) return;
    held.delete(id);
    nodes[id].classList.remove("down");
    if (id === "eat") send("keyup", "KeyE");
  }
  function releaseAll() {
    for (const id of [...held.keys()]) release(id);
    if (running) setRun(false);
  }
  /* ------------------------------------------------------------ the one joystick
     The game's own touch input (floating centre, 8 px dead zone, tap to jump, one
     finger for walking and another for looking) drives this biscuit stick. The stick
     itself takes no pointer events, so there is exactly one input path. */
  let floating = null; // last touch point, kept until the next touch or a resize
  let engaged = false;
  function knob(u, v) {
    const node = nodes.stick;
    if (!node) return;
    const travel = (parseFloat(node.style.width) || 120) * 0.28;
    node.querySelector("i").style.translate = `${u * travel}px ${v * travel}px`;
  }
  function moveHome() {
    const node = nodes.stick;
    if (!node || !floating) return;
    const d = parseFloat(node.style.width) || 120;
    node.style.left = floating.x - d / 2 + "px";
    node.style.top = floating.y - d / 2 + "px";
  }
  globalThis.__eteStick = {
    down(x, y) {
      if (!layer) buildLayer();
      floating = { x, y, w: innerWidth, h: innerHeight };
      engaged = true;
      if (layer.hidden) refresh();
      nodes.stick.classList.add("held");
      knob(0, 0);
      moveHome();
      if (running) send("keydown", "ShiftLeft");
    },
    move: knob,
    up() {
      if (!engaged) return;
      engaged = false;
      nodes.stick?.classList.remove("held"); // the CSS transition glides the knob back
      knob(0, 0);
    },
  };

  function buildLayer() {
    // One layer, one stick, however many times the script or a resize asks for it.
    document.querySelectorAll(".ete-touch").forEach((stale) => stale.remove());
    layer = el("div", "ete ete-touch");
    layer.hidden = true;
    for (const [id, label, icon] of BUTTONS) {
      const b = button("ete-pad ete-pad-" + id, id === "stick" ? `${icon}<i></i>` : `${icon}<span>${label}</span>`);
      b.dataset.pad = id;
      b.tabIndex = -1;
      b.setAttribute("aria-label", label);
      let drag = null;
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          b.setPointerCapture(e.pointerId);
        } catch {}
        if (editing) {
          const r = b.getBoundingClientRect();
          drag = { id: e.pointerId, x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
          return;
        }
        if (id === "stick" || held.has(id)) return;
        held.set(id, e.pointerId);
        b.classList.add("down");
        press(id);
      });
      b.addEventListener("pointermove", (e) => {
        if (drag?.id === e.pointerId) {
          const spot = [(e.clientX - drag.x) / innerWidth, (e.clientY - drag.y) / innerHeight];
          settings.layout[orientation()][id] = spot;
          place();
        }
      });
      const end = (e) => {
        if (drag?.id === e.pointerId) {
          drag = null;
          save();
        }
        if (held.get(id) === e.pointerId) release(id);
      };
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(type, end);
      b.addEventListener("contextmenu", (e) => e.preventDefault());
      nodes[id] = b;
      layer.append(b);
    }
    document.body.append(layer);
  }
  const orientation = () => (innerWidth >= innerHeight ? "land" : "port");
  function safeArea() {
    const s = getComputedStyle(layer);
    return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => parseFloat(v) || 0);
  }
  function place() {
    if (!layer || layer.hidden) return;
    const o = orientation();
    const unit = Math.max(46, Math.min(82, Math.min(innerWidth, innerHeight) * (o === "land" ? 0.135 : 0.14))) * settings.size;
    const [top, right, bottom, left] = safeArea();
    layer.style.setProperty("--ete-unit", unit + "px");
    layer.style.setProperty("--ete-opacity", settings.opacity);
    const size = Object.fromEntries(BUTTONS.map(([id, , , d]) => [id, Math.max(44, Math.round(d * unit))]));
    const spot = spots(unit, size, o === "land", bottom);
    for (const [id] of BUTTONS) {
      const [side, dx, dy] = spot[id];
      const d = size[id];
      const custom = settings.layout[o][id];
      let x = custom ? custom[0] * innerWidth : side === "l" ? left + dx : innerWidth - right - dx;
      let y = custom ? custom[1] * innerHeight : innerHeight - bottom - dy;
      x = Math.max(left + d / 2 + 4, Math.min(innerWidth - right - d / 2 - 4, x));
      y = Math.max(top + d / 2 + 4, Math.min(innerHeight - bottom - d / 2 - 4, y));
      Object.assign(nodes[id].style, { width: d + "px", height: d + "px", left: x - d / 2 + "px", top: y - d / 2 + "px" });
    }
    // Stay where the thumb last was, unless the screen changed shape.
    if (floating && (editing || floating.w !== innerWidth || floating.h !== innerHeight)) floating = null;
    moveHome();
  }
  function startEditing() {
    releaseAll();
    editing = true;
    capture = null;
    modal.dataset.kind = "edit";
    const bar = el("div", "ete-editbar", "<p>Drag the buttons where you like</p>");
    const actions = el("div", "ete-actions");
    const done = button("ete-btn primary", "Done", stopEditing);
    done.dataset.act = "done";
    actions.append(
      done,
      button("ete-btn", "Reset layout", () => {
        settings.layout[orientation()] = {};
        save();
        place();
      }),
    );
    bar.append(actions);
    modal.replaceChildren(layer, bar);
    layer.hidden = false;
    layer.classList.add("editing");
    place();
    done.focus();
  }
  function stopEditing() {
    editing = false;
    layer.classList.remove("editing");
    layer.hidden = true;
    placed = "";
    document.body.append(layer);
    save();
    openControls("touch");
    refresh();
  }

  function playing() {
    const play = document.getElementById("play");
    const ending = document.getElementById("ending");
    return (
      !!play &&
      !document.hidden &&
      !document.querySelector("dialog[open]") &&
      !document.body.classList.contains("cakeIntro") &&
      !(ending && !ending.hidden) &&
      // The title screen is never removed from the page; this class says it is on show.
      !document.body.classList.contains("atTitle") &&
      !document.getElementById("opening")
    );
  }
  let placed = "";
  function refresh() {
    if (!document.body) return;
    const touch = isTouch();
    document.body.classList.toggle("ete-touch-mode", touch);
    if (!layer) buildLayer();
    if (editing) return place();
    const visible = touch && playing();
    const shape = JSON.stringify([innerWidth, innerHeight, settings.size, settings.opacity, settings.layout,
      visible && rowHeight(["cookbook", "choose"]), visible && rowHeight(["utensils"])]);
    if (layer.hidden === visible) {
      if (!visible) releaseAll();
      layer.hidden = !visible;
      placed = "";
    }
    if (visible && shape !== placed) {
      placed = shape;
      place();
    }
    if (visible) {
      const crouched = document.getElementById("stance")?.getAttribute("aria-pressed") === "true";
      nodes.crouch.setAttribute("aria-pressed", crouched);
    }
  }
  addEventListener("blur", releaseAll);
  addEventListener("resize", refresh);
  document.addEventListener("visibilitychange", refresh);

  /* ------------------------------------------------------------ key hints in the game HUD */
  const HINTS = { E: "eat", Z: "undo", Q: "next", C: "crouch", F: "forks", G: "map", B: "book", U: "upgrades", P: "chars", M: "mute", H: "hints", Esc: "pause", Space: "jump", Shift: "run" };
  function hintFor(original, node) {
    if (original === "W A S D") {
      const ids = ["forward", "left", "back", "right"];
      return ids.every((id) => settings.binds[id] === DEFAULTS[id]) ? null : ids.map((id) => keyName(settings.binds[id])).join(" ");
    }
    // "Shift + key" combos use the physical Shift modifier, not the run binding.
    if (original === "Shift" && node.parentElement?.querySelectorAll("kbd").length > 1) return null;
    const id = HINTS[original];
    return !id || settings.binds[id] === DEFAULTS[id] ? null : keyName(settings.binds[id]);
  }
  function fixKeycaps(root) {
    const list = root.matches?.("kbd") ? [root] : root.querySelectorAll?.("kbd") || [];
    for (const node of list) {
      if (node.closest(".ete")) continue;
      const original = node.dataset.eteKey || node.textContent.trim();
      const next = hintFor(original, node);
      if (next == null && !node.dataset.eteKey) continue;
      node.dataset.eteKey = original;
      node.translate = next == null;
      const text = next ?? original;
      if (node.textContent !== text) node.textContent = text;
      // A tooltip that still names the old key would be wrong.
      const host = node.closest("button[title]");
      if (next != null && host?.title.includes("(")) host.removeAttribute("title");
    }
  }
  const refreshKeycaps = () => fixKeycaps(document.body);

  /* ------------------------------------------------------------ full screen */
  const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  let noticeTimer;
  function fullUnavailable() {
    let note = document.querySelector(".ete-toast");
    if (!note) document.body.append((note = el("p", "ete ete-toast")));
    note.setAttribute("role", "status");
    note.textContent = /iPhone|iPad|iPod/.test(navigator.userAgent)
      ? "For full screen, add the game to your Home Screen"
      : "Full screen is not available here";
    note.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (note.hidden = true), 3500);
  }
  function toggleFull() {
    const root = document.documentElement;
    const leaving = !!fullElement();
    const run = leaving
      ? document.exitFullscreen || document.webkitExitFullscreen
      : root.requestFullscreen || root.webkitRequestFullscreen;
    if (!run) return fullUnavailable();
    try {
      run.call(leaving ? document : root)?.catch?.(fullUnavailable);
    } catch {
      fullUnavailable();
    }
  }
  function paintFull() {
    const on = !!fullElement();
    const label = on ? "Exit full screen" : "Full screen";
    for (const b of document.querySelectorAll(".ete-full")) {
      b.querySelector("svg")?.remove();
      b.insertAdjacentHTML("afterbegin", (on ? ICON.windowed : ICON.full).replace("<svg", '<svg class="symbol"'));
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-pressed", on);
      b.title = label;
      const text = b.querySelector("span");
      if (text) text.textContent = label;
    }
  }
  function fullButton(id, cls, html) {
    const b = button(cls + " ete-full", html, () => {
      toggleFull();
      b.blur(); // Space must stay the jump key
    });
    b.id = id;
    b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation());
    return b;
  }
  for (const type of ["fullscreenchange", "webkitfullscreenchange"])
    document.addEventListener(type, () => {
      paintFull();
      refresh();
    });

  /* ------------------------------------------------------------ entries in the existing menus */
  function integrate() {
    const title = document.getElementById("menuOptions");
    if (title && !document.getElementById("ete-menuControls")) {
      const b = button("ete ete-lang ete-menu", `${ICON.pad}<span>Control setup</span>`, () => openControls());
      b.id = "ete-menuControls";
      b.setAttribute("aria-label", "Control setup");
      b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation());
      title.append(b);
    }
    if (title && !document.getElementById("ete-menuFull")) {
      title.append(fullButton("ete-menuFull", "ete ete-lang ete-menu", "<span></span>"));
      paintFull();
    }
    const system = document.querySelector("#play .utilities");
    if (system && !document.getElementById("ete-fullscreen")) {
      const menu = system.querySelector("#menu");
      system.insertBefore(fullButton("ete-fullscreen", "", ""), menu);
      paintFull();
    }
    const pause = document.querySelector("#dialog .pauseOptions");
    const controls = pause?.querySelector("#controls");
    if (controls && !pause.querySelector("#ete-pauseControls")) {
      const b = button("", `${ICON.keys.replace("<svg", '<svg class="symbol"')}<span>Control setup</span>`, () => openControls());
      b.id = "ete-pauseControls";
      controls.after(b);
    }
  }

  new MutationObserver((records) => {
    let added = false;
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeType === 1) {
          added = true;
          fixKeycaps(node);
        }
    if (added && document.body) integrate();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Light poll: menus are opened and hidden by the game through several different paths.
  setInterval(refresh, 250);
})();
