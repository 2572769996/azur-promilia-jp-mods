// The Mods button and popup inside the launcher window (runs in the page; injected by
// launcher-hooks.js).
//
// It adds:
//   - a button in the bottom-left corner, built from the launcher's own 公式サイトへ button
//     images (its baked-in text is covered and our label drawn on top). It says "Mods",
//     "Updates available" or "Restart to finish";
//   - a compact popup above it:
//       LUK.GG Mods — v0.2.0                                (Discord) (GitHub) ×
//       [Check for updates] [Open mods folder] [Remove all mods]
//       (a status line, only for progress or errors)
//       Auto-update on launcher start                                       [x]
//       ─────────────────────────────────────────────────────────────────────
//       one row per mod setting: its name on the left, its control on the right (a checkbox,
//       radios for one or two choices, a list for more, a slider for a range)
//   - a line above the game version with each mod's short status (e.g. "Text: English").
// All actions go through window.lukMods (page-bridge.js).
(() => {
  if (window.__lukModsWindow) return;
  window.__lukModsWindow = true;
  const api = window.lukMods;
  if (!api) return;

  const CSS = `
.lukmods-launch { position:absolute; left:20px; bottom:48px; width:264px; height:72px; z-index:30; cursor:pointer; user-select:none; }
.lukmods-launch img { position:absolute; inset:0; width:264px; height:72px; pointer-events:none; }
.lukmods-launch .lukmods-frame-hover { display:none; }
.lukmods-launch:hover .lukmods-frame { display:none; }
.lukmods-launch:hover .lukmods-frame-hover { display:block; }
.lukmods-launch .lukmods-cover { position:absolute; left:46px; top:24px; width:174px; height:25px; background:#000;
  -webkit-mask-image:linear-gradient(90deg,transparent,#000 10px,#000 calc(100% - 10px),transparent); }
.lukmods-launch:hover .lukmods-cover { background:radial-gradient(ellipse 52% 80% at 50% 50%,rgb(32,98,214),rgb(8,30,86) 55%,#000 100%); }
.lukmods-launch .lukmods-sparkles { position:absolute; inset:0; width:264px; height:72px; pointer-events:none; mix-blend-mode:screen;
  -webkit-mask-image:radial-gradient(circle at 191px 17px,#000 11px,transparent 14px),radial-gradient(circle at 74px 56px,#000 11px,transparent 14px); }
.lukmods-launch .lukmods-label { position:absolute; left:46px; top:24px; width:174px; height:25px; display:flex; align-items:baseline; justify-content:center;
  font-family:Inter,sans-serif; line-height:25px; color:#fff; white-space:nowrap; text-shadow:0 0 6px rgba(120,190,255,.55); }
.lukmods-launch .lukmods-label-main { font-weight:600; font-size:16px; letter-spacing:.3px; }
.lukmods-launch.lukmods-notify .lukmods-label-main { font-size:14px; color:#c8f2ff; animation:lukmods-glow 1.8s ease-in-out infinite; }
@keyframes lukmods-glow { 0%,100% { text-shadow:0 0 6px rgba(120,190,255,.55) } 50% { text-shadow:0 0 12px rgba(127,240,253,1),0 0 3px #fff } }

.lukmods-popup { --surface:#1c1d22; --border:#2f3138; --line:rgba(255,255,255,.07); --text:#e7e8ec; --dim:#8d909b;
  --control:#2b2d34; --control-hover:#34363e; --accent:#7cc4ff;
  position:absolute; left:28px; bottom:128px; width:max-content; min-width:410px; max-width:calc(100% - 56px); max-height:calc(100% - 170px); overflow:auto; z-index:40; box-sizing:border-box;
  padding:8px 8px 12px; border-radius:8px; background:var(--surface); border:1px solid var(--border); color:var(--text);
  box-shadow:0 8px 24px rgba(0,0,0,.45),0 1px 3px rgba(0,0,0,.4); font-family:Inter,sans-serif; font-weight:600; font-size:12px; line-height:1.35;
  color-scheme:dark; accent-color:var(--accent); }
.lukmods-popup[hidden] { display:none; }
.lukmods-popup::-webkit-scrollbar { width:6px; } .lukmods-popup::-webkit-scrollbar-thumb { background:var(--border); border-radius:3px; }
.lukmods-popup button, .lukmods-popup input, .lukmods-popup select { font:inherit; }

.lukmods-head { display:flex; align-items:center; gap:4px; color:var(--dim); }
.lukmods-head h1 { margin:0; padding:0 4px; font:inherit; color:inherit; }
.lukmods-head h1 a { color:inherit; text-decoration:none; cursor:pointer; }
.lukmods-head h1 a:hover { color:var(--text); }
.lukmods-version { font-size:11px; }
.lukmods-icon { display:flex; align-items:center; justify-content:center; width:24px; height:24px; margin:-4px 0; border-radius:6px; color:var(--dim); cursor:pointer; }
.lukmods-icon:hover { color:var(--text); background:var(--line); }
.lukmods-icon svg { width:20px; height:20px; }
.lukmods-icon.lukmods-first { margin-left:auto; }
.lukmods-icon.lukmods-unset { opacity:.4; cursor:default; }
.lukmods-icon.lukmods-unset:hover { color:var(--dim); background:none; }

.lukmods-body { margin-top:20px; padding:0 4px; display:grid; gap:12px; }
.lukmods-actions { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
.lukmods-btn { white-space:nowrap; padding:6px 8px; border-radius:6px; cursor:pointer; color:var(--text); background:var(--control);
  border:1px solid rgba(255,255,255,.06); box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 1px 2px rgba(0,0,0,.35); transition:background .12s; }
.lukmods-btn:hover:not([disabled]) { background:var(--control-hover); }
.lukmods-btn[disabled] { opacity:.55; cursor:default; }
.lukmods-btn.lukmods-accent { color:var(--accent); }
.lukmods-btn.lukmods-danger { background:rgba(248,113,113,.1); color:#fecaca; border-color:rgba(248,113,113,.1); }
.lukmods-btn.lukmods-danger:hover:not([disabled]) { background:rgba(248,113,113,.18); }
.lukmods-status { margin-top:-4px; color:var(--dim); font-weight:450; }
.lukmods-status:empty { display:none; }
.lukmods-progress { height:3px; margin-top:5px; border-radius:2px; background:var(--line); overflow:hidden; }
.lukmods-progress span { display:block; height:100%; width:0; background:var(--accent); transition:width .2s; }
.lukmods-error-text { color:#fca5a5; }
.lukmods-warn-text { color:#fcd34d; }
.lukmods-row { display:flex; align-items:center; gap:8px; }
.lukmods-row > :first-child { flex:1; min-width:0; white-space:nowrap; }
.lukmods-controls { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(64px,auto); gap:16px; padding:0 8px; }
.lukmods-controls.lukmods-single { display:flex; justify-content:flex-end; }
.lukmods-popup label { display:flex; align-items:center; gap:6px; cursor:pointer; }
.lukmods-popup input { margin:0; cursor:pointer; }
.lukmods-popup .lukmods-check { margin:0 8px; }
.lukmods-busy label { cursor:default; opacity:.6; }
.lukmods-busy input, .lukmods-busy select { cursor:default; }
.lukmods-select { min-width:120px; padding:4px 8px; border-radius:6px; color:var(--text); background:var(--control); border:1px solid rgba(255,255,255,.06); cursor:pointer; }
.lukmods-select:hover:not([disabled]) { background:var(--control-hover); }
.lukmods-select[disabled] { opacity:.6; }
.lukmods-range { display:flex; align-items:center; gap:10px; }
.lukmods-range input { width:150px; }
.lukmods-range output { min-width:52px; text-align:right; color:var(--dim); font-variant-numeric:tabular-nums; }
.lukmods-busy .lukmods-range { opacity:.6; }
.lukmods-hr { height:1px; background:var(--line); }
.lukmods-row-status { margin-top:-6px; color:var(--dim); font-weight:450; }
.lukmods-badge.lukmods-working { animation:lukmods-breathe 1.4s ease-in-out infinite; }
.lukmods-badge.lukmods-failed { color:#ff9c9c !important; }
@keyframes lukmods-breathe { 0%,100% { opacity:1 } 50% { opacity:.45 } }
`;

  // Discord and GitHub marks, and a close cross (24x24, drawn in the current text colour).
  const ICONS = {
    discord:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.957 5.669a.06.06 0 0 0-.026-.023a16.5 16.5 0 0 0-4.069-1.262a.06.06 0 0 0-.065.031a11 11 0 0 0-.507 1.041a15.2 15.2 0 0 0-4.572 0a11 11 0 0 0-.515-1.041a.07.07 0 0 0-.066-.031a16.5 16.5 0 0 0-4.069 1.262a.1.1 0 0 0-.027.022a16.86 16.86 0 0 0-2.953 11.377a.07.07 0 0 0 .026.046a16.6 16.6 0 0 0 4.99 2.523a.06.06 0 0 0 .07-.023a12 12 0 0 0 1.029-1.661a.064.064 0 0 0-.028-.085h-.007a11 11 0 0 1-1.564-.747a.064.064 0 0 1-.023-.087l.016-.019q.159-.117.31-.242a.06.06 0 0 1 .065-.009a11.83 11.83 0 0 0 10.048 0a.06.06 0 0 1 .065.008q.152.126.311.243a.065.065 0 0 1 .013.09l-.018.016a10.3 10.3 0 0 1-1.561.742a.064.064 0 0 0-.037.083v.006a13 13 0 0 0 1.021 1.66a.06.06 0 0 0 .07.024a16.6 16.6 0 0 0 4.999-2.522a.07.07 0 0 0 .026-.046a16.76 16.76 0 0 0-2.952-11.376M8.686 14.774a1.92 1.92 0 0 1-1.799-2.014a1.91 1.91 0 0 1 1.799-2.015a1.9 1.9 0 0 1 1.8 2.015a1.91 1.91 0 0 1-1.8 2.014m6.644 0a1.92 1.92 0 0 1-1.799-2.014a1.91 1.91 0 0 1 1.799-2.015a1.9 1.9 0 0 1 1.8 2.015a1.906 1.906 0 0 1-1.8 2.014"/></svg>',
    github:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M12.026 2c-5.509 0-9.974 4.465-9.974 9.974c0 4.406 2.857 8.145 6.821 9.465c.499.09.679-.217.679-.481c0-.237-.008-.865-.011-1.696c-2.775.602-3.361-1.338-3.361-1.338c-.452-1.152-1.107-1.459-1.107-1.459c-.905-.619.069-.605.069-.605c1.002.07 1.527 1.028 1.527 1.028c.89 1.524 2.336 1.084 2.902.829c.091-.645.351-1.085.635-1.334c-2.214-.251-4.542-1.107-4.542-4.93c0-1.087.389-1.979 1.024-2.675c-.101-.253-.446-1.268.099-2.64c0 0 .837-.269 2.742 1.021a9.6 9.6 0 0 1 2.496-.336a9.6 9.6 0 0 1 2.496.336c1.906-1.291 2.742-1.021 2.742-1.021c.545 1.372.203 2.387.099 2.64c.64.696 1.024 1.587 1.024 2.675c0 3.833-2.33 4.675-4.552 4.922c.355.308.675.916.675 1.846c0 1.334-.012 2.41-.012 2.737c0 .267.178.577.687.479C19.146 20.115 22 16.379 22 11.974C22 6.465 17.535 2 12.026 2"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2" d="m8 8l4 4m0 0l4 4m-4-4l4-4m-4 4l-4 4"/></svg>',
  };

  let status = null;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // ------------------------------------------------------------ the button

  function addButton() {
    if (document.querySelector('.lukmods-launch')) return;
    const app = document.querySelector('.app-container');
    const site = document.querySelector('.game-control-container .button-order-wrapper .control-btn');
    const siteHover = document.querySelector('.game-control-container .button-order-wrapper .control-btn-hover');
    if (!app || !site || !siteHover) return;
    if (!document.getElementById('lukmods-style')) {
      const style = el('style');
      style.id = 'lukmods-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    const b = el('div', 'lukmods-launch');
    b.setAttribute('role', 'button');
    const frame = el('img', 'lukmods-frame');
    frame.src = site.src;
    const frameHover = el('img', 'lukmods-frame-hover');
    frameHover.src = siteHover.src;
    frame.draggable = frameHover.draggable = false;
    // the sparkles of the frame stay on top of the cover
    const sparkles = el('div', 'lukmods-sparkles');
    const sp = el('img', 'lukmods-frame');
    sp.src = site.src;
    const spHover = el('img', 'lukmods-frame-hover');
    spHover.src = siteHover.src;
    sparkles.append(sp, spHover);
    const label = el('div', 'lukmods-label');
    label.append(el('span', 'lukmods-label-main', 'Mods'));
    b.append(frame, frameHover, el('div', 'lukmods-cover'), sparkles, label);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });
    app.appendChild(b);
    renderButton();
  }

  /** The button only says Mods, Updates available or Restart to finish (progress is in the popup). */
  function renderButton() {
    const b = document.querySelector('.lukmods-launch');
    if (!b || !status) return;
    const text = status.needsRestart ? 'Restart to finish' : status.updates.count ? 'Updates available' : 'Mods';
    b.classList.toggle('lukmods-notify', text !== 'Mods');
    b.querySelector('.lukmods-label-main').textContent = text;
    b.title = text === 'Mods' ? 'LUK.GG Mods' : text;
  }

  // ------------------------------------------------------------ the popup

  let popup = null;

  function toggle(open) {
    if (!popup) buildPopup();
    const show = open === undefined ? popup.hidden : open;
    popup.hidden = !show;
    renderBadge();
    if (show) {
      renderPopup();
      // a fresh look for updates whenever the popup opens (it is cheap: nothing is downloaded)
      if (!status.busy) api.checkUpdates().then(setStatus, () => {});
    }
  }

  /** A header link: LUK.GG in the title, or the Discord / GitHub icon. */
  function siteLink(name, cls, content) {
    const a = el('a', `${cls} lukmods-site-link`);
    a.dataset.link = name;
    if (content.startsWith('<')) a.innerHTML = content;
    else a.textContent = content;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (!a.classList.contains('lukmods-unset')) api.openLink(name);
    });
    return a;
  }

  function buildPopup() {
    popup = el('div', 'lukmods-popup');
    popup.hidden = true;
    popup.addEventListener('click', (e) => e.stopPropagation());

    // LUK.GG Mods — v0.2.0                                 (Discord) (GitHub) ×
    const head = el('header', 'lukmods-head');
    const title = el('h1');
    title.append(siteLink('website', '', 'LUK.GG'), ' Mods ', el('span', 'lukmods-version'));
    const close = el('a', 'lukmods-icon');
    close.innerHTML = ICONS.close;
    close.title = 'Close';
    close.addEventListener('click', () => toggle(false));
    head.append(title, siteLink('discord', 'lukmods-icon lukmods-first', ICONS.discord), siteLink('github', 'lukmods-icon', ICONS.github), close);

    const body = el('div', 'lukmods-body');
    const actions = el('div', 'lukmods-actions');
    const main = el('button', 'lukmods-btn lukmods-main-action', 'Check for updates');
    main.addEventListener('click', () => mainAction());
    const folder = el('button', 'lukmods-btn', 'Open mods folder');
    folder.addEventListener('click', () => api.openFolder());
    const remove = el('button', 'lukmods-btn lukmods-danger', 'Remove all mods');
    remove.title = 'Put back the original game files and remove the Mods button from the launcher.';
    remove.addEventListener('click', () => {
      const ok = window.confirm(
        'Remove all mods?\n\nThe launcher closes, the original game files are put back, the Mods button is removed from the launcher and the mod folder (with its settings and backups) is deleted. A window shows each step. To use the mods again, run windows-install-azuprojp-mods.bat.',
      );
      if (ok) api.revertAll();
    });
    actions.append(main, folder, remove);

    const auto = el('div', 'lukmods-row lukmods-auto');
    const autoBox = el('input', 'lukmods-check');
    autoBox.type = 'checkbox';
    autoBox.addEventListener('change', () => run(() => api.setAutoUpdate(autoBox.checked)));
    auto.append(el('span', '', 'Auto-update on launcher start'), autoBox);
    auto.title = 'When the launcher starts, check for mod updates and install them.';

    const closeLauncher = el('div', 'lukmods-row lukmods-close-launcher');
    const closeBox = el('input', 'lukmods-check');
    closeBox.type = 'checkbox';
    closeBox.addEventListener('change', () => run(() => api.setCloseLauncherAfterStart(closeBox.checked)));
    closeLauncher.append(el('span', '', 'Close launcher after starting the game'), closeBox);
    closeLauncher.title = 'Close after the game starts successfully. The game keeps running independently. Changing this preference does not rebuild game files.';

    body.append(actions, el('div', 'lukmods-status'), auto, closeLauncher, el('div', 'lukmods-hr'), el('div', 'lukmods-mods'));
    popup.append(head, body);
    document.querySelector('.app-container').appendChild(popup);
    document.addEventListener('click', () => toggle(false));
    document.addEventListener('keydown', (e) => e.key === 'Escape' && toggle(false));
  }

  // The first button: Check for updates, Install updates, or Restart launcher.
  function mainAction() {
    if (status.busy || checking) return;
    if (status.needsRestart) api.restart();
    else if (status.updates.count) run(() => api.applyUpdates());
    else checkNow();
  }

  // Feedback for a check the user started: "Checking..." while it runs, then "Up to date!".
  let checking = false;
  let checkNote = 0;
  async function checkNow() {
    checking = true;
    renderPopup();
    const started = Date.now();
    let s = null;
    try {
      s = await api.checkUpdates();
    } catch {}
    // keep "Checking..." visible long enough to be seen
    await new Promise((r) => setTimeout(r, Math.max(0, 600 - (Date.now() - started))));
    checking = false;
    checkNote = Date.now() + 2500;
    setTimeout(renderPopup, 2600);
    setStatus(s || (await api.getStatus()));
  }

  // Progress is shown where the work was started (status.activity):
  //   'update'      under the buttons            "Installing updates…"
  //   'setting'     on that mod's row            "Applying…"
  //   'background'  above the game version      "Updating game files…" (launcher start, game start)
  // With the popup closed, any work shows above the game version.
  const LABELS = { update: 'Installing updates…', setting: 'Applying…', background: 'Updating game files…' };
  // A background check that finds everything current is not shown (it takes a moment and changes nothing).
  const working = (s) => s.busy && !(s.activity === 'background' && s.phase === 'start');

  function progressEl(s, cls) {
    const box = el('div', cls, LABELS[s.activity] || 'Working…');
    const bar = el('div', 'lukmods-progress');
    const fill = el('span');
    fill.style.width = `${Math.round((s.frac || 0) * 100)}%`;
    bar.appendChild(fill);
    box.appendChild(bar);
    return box;
  }

  /** Under the buttons: update / background progress and problems (a setting's are on its row). */
  function renderStatus(box, s) {
    box.innerHTML = '';
    const line = (cls, text) => box.appendChild(el('div', cls, text));
    if (s.busy) {
      if (working(s) && s.activity !== 'setting') box.appendChild(progressEl(s, ''));
      return;
    }
    if (s.updates.error && Date.now() < checkNote) line('lukmods-error-text', `Could not check for updates: ${s.updates.error}`);
    if (s.updates.held) line('', s.updates.held);
    if (s.error && s.activity !== 'setting') line('lukmods-error-text', s.error);
    for (const w of s.warnings || []) line('lukmods-warn-text', w);
  }

  /** Under a mod's rows: "Applying…" while its new setting is built, or why that failed. */
  function modStatus(mod, s) {
    if (s.activity !== 'setting' || s.activityMod !== mod.id) return null;
    if (s.busy) return progressEl(s, 'lukmods-row-status');
    if (s.error) return el('div', 'lukmods-row-status lukmods-error-text', s.error);
    return null;
  }

  let pending = null; // { mod, key, value } being applied
  let dragging = false; // a slider is held: redrawing now would drop it

  /** One row per setting: the mod's name (or the setting's label) on the left, its control on the right. */
  function settingRows(mod, s) {
    const rows = [];
    const many = mod.settings.length > 1;
    for (const setting of mod.settings) {
      const row = el('div', `lukmods-row ${s.busy ? 'lukmods-busy' : ''}`);
      row.appendChild(el('div', '', many ? setting.label || setting.key : mod.name));
      const controls = el('div', 'lukmods-controls');
      const change = (value) => {
        if (status.busy || value === setting.value) return;
        pending = { mod: mod.id, key: setting.key, value };
        run(() => api.setSetting(mod.id, setting.key, value)).finally(() => {
          pending = null;
          renderPopup();
        });
      };
      // while a choice is being applied, show it as selected already
      const shown = pending && pending.mod === mod.id && pending.key === setting.key ? pending.value : setting.value;
      if (setting.type === 'choice' && setting.options.length > 2) {
        // three or more choices: a list
        const select = el('select', 'lukmods-select');
        for (const opt of setting.options) {
          const option = el('option', '', opt.label);
          option.value = opt.value;
          select.appendChild(option);
        }
        select.value = shown;
        select.disabled = s.busy;
        select.addEventListener('change', () => change(setting.options.find((o) => o.value === select.value).value));
        controls.classList.add('lukmods-single');
        controls.appendChild(select);
      } else if (setting.type === 'choice') {
        const group = `lukmods-${mod.id}-${setting.key}`;
        for (const opt of setting.options) {
          const label = el('label');
          const input = el('input');
          input.type = 'radio';
          input.name = group;
          input.checked = opt.value === shown;
          input.disabled = s.busy;
          input.addEventListener('change', () => change(opt.value));
          label.append(input, opt.label.replace(/\s*\(Original\)$/, ''));
          label.title = opt.label;
          controls.appendChild(label);
        }
      } else if (setting.type === 'range') {
        // a slider: { min, max, step, prefix, suffix, offLabel }; applied when it is let go
        const box = el('div', 'lukmods-range');
        const input = el('input');
        input.type = 'range';
        input.min = setting.min;
        input.max = setting.max;
        input.step = setting.step || 1;
        input.value = Number(shown) || 0;
        input.disabled = s.busy;
        const out = el('output');
        const show = () => {
          const v = Number(input.value);
          out.textContent = v === Number(setting.min) && setting.offLabel ? setting.offLabel : `${setting.prefix || ''}${v}${setting.suffix || ''}`;
        };
        show();
        input.addEventListener('input', show);
        input.addEventListener('pointerdown', () => (dragging = true));
        input.addEventListener('change', () => {
          dragging = false;
          change(Number(input.value));
        });
        input.addEventListener('pointerup', () => setTimeout(() => (dragging = false), 0));
        box.append(input, out);
        controls.classList.add('lukmods-single');
        controls.appendChild(box);
      } else if (setting.type === 'toggle') {
        const label = el('label');
        const input = el('input');
        input.type = 'checkbox';
        input.checked = Boolean(shown);
        input.disabled = s.busy;
        input.addEventListener('change', () => change(input.checked));
        label.appendChild(input);
        controls.classList.add('lukmods-single');
        controls.appendChild(label);
      } else {
        continue;
      }
      row.appendChild(controls);
      rows.push(row);
    }
    return rows;
  }

  function renderPopup() {
    if (!popup || popup.hidden || !status || dragging) return;
    const s = status;
    popup.querySelector('.lukmods-version').textContent = s.version ? `— v${s.version}` : '';
    for (const a of popup.querySelectorAll('.lukmods-site-link')) {
      const url = s.links && s.links[a.dataset.link];
      a.classList.toggle('lukmods-unset', !url);
      a.title = url || 'Address not set yet';
    }
    const main = popup.querySelector('.lukmods-main-action');
    const upToDate = !s.updates.error && !s.updates.held && Date.now() < checkNote;
    main.textContent = s.needsRestart ? 'Restart launcher' : s.updates.count ? 'Install updates' : checking ? 'Checking...' : upToDate ? 'Up to date!' : 'Check for updates';
    main.classList.toggle('lukmods-accent', Boolean(s.needsRestart || s.updates.count));
    main.disabled = Boolean(s.busy || checking);
    popup.querySelector('.lukmods-auto input').checked = Boolean(s.autoUpdate);
    popup.querySelector('.lukmods-close-launcher input').checked = Boolean(s.closeLauncherAfterStart);
    renderStatus(popup.querySelector('.lukmods-status'), s);
    const list = popup.querySelector('.lukmods-mods');
    list.innerHTML = '';
    list.style.cssText = 'display:grid; gap:12px;';
    for (const mod of s.mods) {
      for (const row of settingRows(mod, s)) list.appendChild(row);
      const note = modStatus(mod, s);
      if (note) list.appendChild(note);
    }
  }

  // ------------------------------------------------------------ line above the game version

  function renderBadge() {
    const version = document.querySelector('.game-version:not(.lukmods-badge)');
    if (!version || !status) return;
    let line = document.querySelector('.lukmods-badge');
    if (!line) {
      line = version.cloneNode(false);
      line.classList.add('lukmods-badge');
      line.style.transform = 'translateY(-20px)';
      line.style.cursor = 'pointer';
      line.addEventListener('click', (e) => {
        e.stopPropagation();
        toggle(true);
      });
      version.parentNode.insertBefore(line, version);
    }
    const s = status;
    const popupOpen = popup && !popup.hidden;
    let text = s.mods.map((m) => m.badge).filter(Boolean).join(' · ');
    let state = '';
    if (working(s) && (!popupOpen || s.activity === 'background')) [text, state] = [LABELS[s.activity] || 'Working…', 'lukmods-working'];
    else if (!s.busy && s.error && s.activity === 'background') [text, state] = ["Couldn't update game files (open Mods)", 'lukmods-failed'];
    line.textContent = text;
    line.classList.toggle('lukmods-working', state === 'lukmods-working');
    line.classList.toggle('lukmods-failed', state === 'lukmods-failed');
  }

  // ------------------------------------------------------------ wiring

  function setStatus(s) {
    status = s;
    renderButton();
    renderPopup();
    renderBadge();
  }

  async function run(fn) {
    try {
      await fn();
    } catch (e) {
      // the error is also in the status (shown in the popup)
    }
    setStatus(await api.getStatus());
  }

  api.onStatus(setStatus);

  const refresh = () => {
    addButton();
    if (status && !document.querySelector('.lukmods-badge')) renderBadge();
    if (popup && !popup.isConnected) {
      const app = document.querySelector('.app-container');
      if (app) app.appendChild(popup);
    }
  };
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });

  // The launcher's own download / repair / install panel (white, across the bottom of the window)
  // covers the button's corner: hide the button, and close the popup, while it is on screen.
  const LAUNCHER_PANELS = '.download-process-container, .install-process-container';
  const panelShown = () => [...document.querySelectorAll(LAUNCHER_PANELS)].some((p) => p.offsetParent !== null && p.getBoundingClientRect().height > 0);
  let hiddenForPanel = false;
  setInterval(() => {
    const b = document.querySelector('.lukmods-launch');
    if (!b) return;
    const hide = panelShown();
    if (hide === hiddenForPanel) return;
    hiddenForPanel = hide;
    b.style.display = hide ? 'none' : '';
    if (hide && popup && !popup.hidden) toggle(false);
  }, 300);

  api.getStatus().then((s) => {
    status = s;
    refresh();
    setStatus(s);
  });
})();
