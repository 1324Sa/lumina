import {
  assemble, Machine, makeConfig, PRESETS, UNITS, LANES, hex64, MEM_SIZE,
} from './lumina-core.js';
import { EXAMPLES } from './examples.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtNum = (x, d = 0) => Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtF = (x) => (Number.isFinite(x) ? String(parseFloat(x.toPrecision(6))) : String(x));

const srcEl = $('src');
const gutter = $('gutter');
const consoleEl = $('console');
const statusEl = $('status');

let presetKey = 'stacked';
let cfg = makeConfig(presetKey);
let asm = null;
let machine = null;
let dirty = true;
let printed = 0;
let regFmt = 'dec';
let vecFmt = 'i32';
let memFmt = 'i32';
let errorLines = new Set();

/* ---------------- storage helpers (never fatal) ---------------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
const b64e = (s) => { const b = new TextEncoder().encode(s); let t = ''; b.forEach((x) => { t += String.fromCharCode(x); }); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64d = (s) => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return new TextDecoder().decode(Uint8Array.from(t, (c) => c.charCodeAt(0))); };

/* ---------------- console ---------------- */
function log(text, cls = 'o') {
  const d = document.createElement('div');
  d.className = cls;
  d.textContent = text;
  consoleEl.append(d);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}
function clearConsole() { consoleEl.innerHTML = ''; }
function setStatus(text, ok = true) { statusEl.textContent = text; statusEl.className = `status ${ok ? 'ok' : 'bad'}`; }

/* ---------------- editor ---------------- */
function curLine() {
  if (!machine || !asm || !asm.ok) return -1;
  const b = asm.program.bundles[machine.pc];
  return b && b[0] && !machine.halted ? b[0].line : -1;
}
function updateGutter() {
  const n = srcEl.value.split('\n').length;
  const cl = curLine();
  let html = '';
  for (let i = 1; i <= n; i++) {
    const cls = errorLines.has(i) ? 'err' : i === cl ? 'cur' : '';
    html += cls ? `<span class="${cls}">${i}</span>\n` : `${i}\n`;
  }
  gutter.innerHTML = html;
  gutter.scrollTop = srcEl.scrollTop;
}
srcEl.addEventListener('scroll', () => { gutter.scrollTop = srcEl.scrollTop; });
let saveTimer = null;
srcEl.addEventListener('input', () => {
  dirty = true;
  errorLines = new Set();
  updateGutter();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set('lumina.src', srcEl.value), 400);
});
srcEl.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    const s = srcEl.selectionStart, t = srcEl.selectionEnd;
    srcEl.setRangeText('        ', s, t, 'end');
    srcEl.dispatchEvent(new Event('input'));
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); }
  if (e.key === 'F10') { e.preventDefault(); step(); }
});

/* ---------------- assemble / run ---------------- */
function assembleNow(quiet = false) {
  clearConsole();
  printed = 0;
  asm = assemble(srcEl.value);
  errorLines = new Set(asm.errors.map((e) => e.line));
  for (const e of asm.errors) log(`line ${e.line}: error: ${e.msg}`, 'e');
  for (const w of asm.warnings) log(`line ${w.line}: warning: ${w.msg}`, 'w');
  dirty = false;
  if (!asm.ok) {
    machine = null;
    setStatus(`${asm.errors.length} error${asm.errors.length > 1 ? 's' : ''}`, false);
    renderAll();
    return false;
  }
  const nIns = asm.program.bundles.reduce((a, b) => a + b.length, 0);
  if (!quiet) log(`Assembled ${nIns} instructions in ${asm.program.bundles.length} bundles (${nIns * 8} bytes of machine code).`, 'i');
  machine = new Machine(asm.program, cfg);
  setStatus('ready');
  fillMemSymbols();
  renderAll();
  return true;
}
function ensureMachine() {
  if (dirty || !asm) return assembleNow();
  if (!asm.ok) return false;
  if (!machine) { machine = new Machine(asm.program, cfg); printed = 0; }
  return true;
}
function flushOutput() {
  while (printed < machine.output.length) log(machine.output[printed++], 'o');
}
function finishMessage() {
  const s = machine.stats();
  if (s.error) { log(`stopped: ${s.error}`, 'e'); setStatus('error', false); }
  else if (machine.halted) { log(`HALT after ${fmtNum(s.cycles)} cycles (${fmtNum(s.timeNs, 2)} ns at ${cfg.clockGHz} GHz), ${fmtNum(s.energyPj.total / 1000, 3)} nJ.`, 's'); setStatus('halted'); }
}
function run() {
  if (!ensureMachine()) return;
  if (machine.halted) { machine.reset(); printed = 0; log('-- reset --', 'i'); }
  machine.run();
  flushOutput();
  finishMessage();
  renderAll();
}
function step() {
  if (!ensureMachine()) return;
  if (machine.halted) { log('Machine has halted. Press Reset to start again.', 'i'); return; }
  machine.step();
  flushOutput();
  if (machine.halted) finishMessage(); else setStatus(`bundle ${machine.pc}`);
  renderAll();
}
function reset() {
  if (!ensureMachine()) return;
  machine.reset();
  printed = 0;
  log('-- reset --', 'i');
  setStatus('ready');
  renderAll();
}
$('btnRun').onclick = run;
$('btnStep').onclick = step;
$('btnReset').onclick = reset;
$('btnAsm').onclick = () => assembleNow();

/* ---------------- rendering ---------------- */
function renderAll() {
  renderStats();
  renderRegs();
  renderVecs();
  renderMem();
  renderListing();
  renderTimeline();
  updateGutter();
}

function renderStats() {
  $('presetName').textContent = presetKey === 'custom' ? 'custom parameters' : PRESETS[presetKey].name;
  const kv = $('statsKv');
  if (!machine) { kv.innerHTML = '<span>No program loaded</span><span>—</span>'; $('cycleBar').innerHTML = ''; $('energyBar').innerHTML = ''; return; }
  const s = machine.stats();
  const rows = [
    ['Cycles', fmtNum(s.cycles)],
    ['Time', `${fmtNum(s.timeNs, 2)} ns`],
    ['Bundles issued', fmtNum(s.bundles)],
    ['Instructions executed', `${fmtNum(s.ops)}${s.nullified ? ` (+${s.nullified} predicated off)` : ''}`],
    ['Instructions per cycle', fmtNum(s.opsPerCycle, 2)],
    ['Data-stall cycles', fmtNum(s.dataStalls)],
    ['Memory-port stall cycles', fmtNum(s.memStalls)],
    ['Branches taken (penalty)', `${fmtNum(s.branchesTaken)} (${fmtNum(s.penaltyCycles)} cyc)`],
    ['Data moved', `${fmtNum(s.bitsMoved / 8)} bytes`],
    ['Energy', `${fmtNum(s.energyPj.total / 1000, 3)} nJ`],
  ];
  kv.innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
  const issuing = s.bundles;
  const rest = Math.max(0, s.cycles - issuing - s.dataStalls - s.memStalls - s.penaltyCycles);
  const parts = [[issuing, '#4f7dff'], [s.dataStalls + rest, '#ffc45c'], [s.memStalls, '#ff8a3d'], [s.penaltyCycles, '#ff4f6d']];
  const tot = parts.reduce((a, [v]) => a + v, 0) || 1;
  $('cycleBar').innerHTML = parts.map(([v, c]) => `<i style="width:${(100 * v) / tot}%;background:${c}" title="${fmtNum(v)} cycles"></i>`).join('');
  const e = s.energyPj;
  const et = e.total || 1;
  $('energyBar').innerHTML = [[e.compute, '#3fe0a0'], [e.movement, '#2fc6ff'], [e.static, '#b48cff']]
    .map(([v, c]) => `<i style="width:${(100 * v) / et}%;background:${c}" title="${fmtNum(v, 1)} pJ"></i>`).join('');
}

function regText(v) {
  return regFmt === 'hex' ? `0x${BigInt.asUintN(64, v).toString(16).toUpperCase()}` : v.toString();
}
function renderRegs() {
  const regs = $('regs');
  if (!machine) { regs.innerHTML = ''; $('preds').innerHTML = ''; return; }
  const names = { 0: 'r0 zero', 30: 'r30 sp', 31: 'r31 ra' };
  let html = '';
  for (let i = 0; i < 32; i++) {
    const chg = machine.changed.has(`r${i}`) ? ' class="chg"' : '';
    html += `<div${chg}><span>${names[i] || `r${i}`}</span><span>${regText(machine.R[i])}</span></div>`;
  }
  regs.innerHTML = html;
  let p = '';
  for (let i = 0; i < 8; i++) p += `<span class="${machine.P[i] ? 't' : ''}">p${i}=${machine.P[i] ? 'T' : 'F'}</span>`;
  $('preds').innerHTML = p;
  $('pcVal').textContent = machine.pc;
  $('cycVal').textContent = fmtNum(machine.halted ? machine.stats().cycles : machine.cycle);
}

function renderVecs() {
  const box = $('vecs');
  if (!machine) { box.innerHTML = ''; return; }
  const all = $('vecAll').checked;
  let html = `<div class="lanes"><span class="h"></span>${Array.from({ length: LANES }, (_, i) => `<span class="h">${i}</span>`).join('')}</div>`;
  let shown = 0;
  for (let v = 0; v < 32; v++) {
    const base = v * LANES;
    const lanesI = machine.Vi.subarray(base, base + LANES);
    if (!all && lanesI.every((x) => x === 0) && !machine.changed.has(`v${v}`)) continue;
    shown++;
    const vals = vecFmt === 'f32' ? Array.from(machine.Vf.subarray(base, base + LANES), fmtF) : Array.from(lanesI, String);
    html += `<div class="lanes${machine.changed.has(`v${v}`) ? ' chg' : ''}"><span class="nm">v${v}</span>${vals.map((x) => `<span title="${esc(x)}">${esc(x)}</span>`).join('')}</div>`;
  }
  if (!shown) html += '<p class="small muted">All vector registers are zero. Tick "show all 32" to see them anyway.</p>';
  box.innerHTML = html;
}
$('vecAll').onchange = renderVecs;

function fillMemSymbols() {
  const sel = $('memSym');
  const syms = Object.entries(asm.program.symbols).filter(([, s]) => s.kind === 'data');
  sel.innerHTML = `<option value="">jump to label…</option>${syms.map(([n, s]) => `<option value="${s.value}">${esc(n)} (0x${s.value.toString(16)})</option>`).join('')}`;
  if (syms.length) $('memAddr').value = `0x${syms[0][1].value.toString(16)}`;
}
$('memSym').onchange = (e) => { if (e.target.value) { $('memAddr').value = `0x${Number(e.target.value).toString(16)}`; renderMem(); } };
$('memAddr').addEventListener('change', renderMem);
function renderMem() {
  const box = $('memView');
  if (!machine) { box.innerHTML = ''; return; }
  let start = parseInt($('memAddr').value, $('memAddr').value.trim().toLowerCase().startsWith('0x') ? 16 : 10);
  if (!Number.isFinite(start) || start < 0) start = 0;
  start = Math.min(start - (start % 4), MEM_SIZE - 256);
  const changed = new Set(machine.memChanged);
  let html = '';
  for (let r = 0; r < 16; r++) {
    const a = start + r * 16;
    html += `<div class="row"><span>${a.toString(16).padStart(4, '0')}</span>`;
    for (let c = 0; c < 4; c++) {
      const ad = a + c * 4;
      let t;
      if (memFmt === 'f32') t = fmtF(machine.readF32(ad));
      else if (memFmt === 'hex') t = (machine.readI32(ad) >>> 0).toString(16).padStart(8, '0');
      else t = String(machine.readI32(ad));
      const hit = [...changed].some((x) => ad >= x && ad < x + 64);
      html += `<span${hit ? ' class="chg"' : ''}>${t}</span>`;
    }
    html += '</div>';
  }
  box.innerHTML = html;
}

function renderListing() {
  const t = $('listing');
  if (!asm || !asm.ok) { t.innerHTML = '<tr><td class="muted">Assemble a program to see its machine code.</td></tr>'; return; }
  const pc = machine && !machine.halted ? machine.pc : -1;
  let html = '<tr><td class="b">bundle</td><td class="b">line</td><td class="b">machine word</td><td class="b">P</td><td class="b">source</td></tr>';
  asm.program.bundles.forEach((b, bi) => {
    b.forEach((ins, k) => {
      html += `<tr class="${k === 0 ? 'bstart' : ''}${bi === pc ? ' pc' : ''}"><td class="b">${k === 0 ? bi : ''}</td><td class="b">${ins.line}</td><td class="hex">${hex64(ins.word)}</td><td>${ins.parallel ? 1 : 0}</td><td>${esc(ins.src)}</td></tr>`;
    });
  });
  t.innerHTML = html;
}

function renderTimeline() {
  const box = $('timeline');
  if (!machine || !machine.timeline.length) { box.innerHTML = '<p class="small muted">Run or step the program to fill the timeline.</p>'; return; }
  const rows = machine.timeline.slice(-80).reverse();
  box.innerHTML = '<div class="tl-row b"><span class="dim">cycle</span><span class="dim">stall</span><span class="dim">bundle</span></div>' +
    rows.map((r) => `<div class="tl-row"><span>${fmtNum(r.issue)}</span><span class="st">${r.dataStall + r.memStall ? `+${r.dataStall + r.memStall}` : ''}</span><span class="ops" title="${esc(r.ops)}">#${r.bundle} ${esc(r.ops)}</span></div>`).join('');
}

/* ---------------- tabs & toggles ---------------- */
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('on', p.id === `tab-${b.dataset.tab}`));
});
function seg(id, cb) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $(id).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    cb(b.dataset.f);
  });
}
seg('regFmt', (f) => { regFmt = f; renderRegs(); });
seg('vecFmt', (f) => { vecFmt = f; renderVecs(); });
seg('memFmt', (f) => { memFmt = f; renderMem(); });

/* ---------------- config ---------------- */
const CFG_FIELDS = [
  ['clockGHz', 'Clock (GHz)', 0.1],
  ['memLatency', 'Memory latency (cycles)', 1],
  ['linkBitsPerCycle', 'Link bandwidth (bits/cycle)', 1],
  ['linkPjPerBit', 'Link energy (pJ/bit)', 0.01],
  ['staticPowerMw', 'Static / laser power (mW)', 1],
  ['branchPenalty', 'Taken-branch penalty (cycles)', 1],
];
function presetOptions() {
  const sel = $('preset');
  sel.innerHTML = Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join('') +
    (presetKey === 'custom' ? '<option value="custom">Custom parameters</option>' : '');
  sel.value = presetKey;
}
function fillCfg() {
  $('cfgFields').innerHTML = CFG_FIELDS.map(([k, label, stepv]) =>
    `<label>${label}<input type="number" step="${stepv}" min="0" data-k="${k}" value="${cfg[k]}"></label>`).join('');
  $('unitFields').innerHTML = Object.entries(UNITS).filter(([k]) => k !== 'dbg').map(([k, u]) => `
    <label>${esc(u.label)} ${k === 'mem' || k === 'vmem' ? '' : 'latency'}
      ${k === 'mem' || k === 'vmem' ? '<input type="text" disabled value="uses memory latency">' : `<input type="number" min="0" step="1" data-u="${k}" data-f="lat" value="${cfg.units[k].lat}">`}
    </label>
    <label>${esc(u.label)} pJ/op<input type="number" min="0" step="0.1" data-u="${k}" data-f="pj" value="${cfg.units[k].pj}"></label>`).join('');
}
function onCfgEdit(e) {
  const t = e.target;
  const v = parseFloat(t.value);
  if (!Number.isFinite(v) || v < 0) return;
  if (t.dataset.k) {
    if ((t.dataset.k === 'clockGHz' || t.dataset.k === 'linkBitsPerCycle') && v <= 0) return;
    cfg[t.dataset.k] = v;
  } else if (t.dataset.u) cfg.units[t.dataset.u][t.dataset.f] = v;
  else return;
  presetKey = 'custom';
  cfg.preset = 'custom';
  presetOptions();
  machine = null;
  renderStats();
  setStatus('parameters changed — press Run');
}
$('cfgFields').addEventListener('change', onCfgEdit);
$('unitFields').addEventListener('change', onCfgEdit);
$('preset').onchange = (e) => {
  presetKey = e.target.value;
  if (presetKey !== 'custom') cfg = makeConfig(presetKey);
  presetOptions();
  fillCfg();
  store.set('lumina.preset', presetKey);
  if (asm && asm.ok && !dirty) { machine = null; run(); } else renderStats();
};
$('btnCfgReset').onclick = () => {
  if (presetKey === 'custom') presetKey = 'stacked';
  cfg = makeConfig(presetKey);
  presetOptions();
  fillCfg();
  machine = null;
  renderStats();
};

/* ---------------- experiments ---------------- */
function runFresh(config, opts = {}) {
  const a = assemble(srcEl.value, opts);
  if (!a.ok) return { error: 'Program has assembly errors — fix them first.' };
  const m = new Machine(a.program, config);
  const s = m.run();
  return { a, m, s };
}
const out = $('compareOut');
function table(head, rows) {
  return `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th${h.n ? ' class="num"' : ''}>${h.t || h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
$('btnCompare').onclick = () => {
  const configs = Object.keys(PRESETS).map((k) => [PRESETS[k].name, makeConfig(k)]);
  if (presetKey === 'custom') configs.push(['Custom parameters', cfg]);
  const res = configs.map(([name, c]) => ({ name, c, r: runFresh(c) }));
  if (res[0].r.error) { out.innerHTML = `<p class="status bad">${res[0].r.error}</p>`; return; }
  const bad = res.find((x) => x.r.s.error);
  const minC = Math.min(...res.map((x) => x.r.s.cycles));
  const minE = Math.min(...res.map((x) => x.r.s.energyPj.total));
  const minEdp = Math.min(...res.map((x) => x.r.s.edp));
  const rows = res.map(({ name, r: { s } }) => `<tr><td>${esc(name)}</td>
    <td class="num${s.cycles === minC ? ' best' : ''}">${fmtNum(s.cycles)}</td>
    <td class="num">${fmtNum(s.timeNs, 2)}</td>
    <td class="num">${fmtNum(s.dataStalls + s.memStalls)}</td>
    <td class="num">${fmtNum(s.energyPj.compute / 1000, 3)}</td>
    <td class="num">${fmtNum(s.energyPj.movement / 1000, 3)}</td>
    <td class="num">${fmtNum(s.energyPj.static / 1000, 3)}</td>
    <td class="num${s.energyPj.total === minE ? ' best' : ''}">${fmtNum(s.energyPj.total / 1000, 3)}</td>
    <td class="num${s.edp === minEdp ? ' best' : ''}">${fmtNum(s.edp / 1000, 1)}</td></tr>`);
  out.innerHTML = table(['Memory system', { t: 'Cycles', n: 1 }, { t: 'Time ns', n: 1 }, { t: 'Stalls', n: 1 }, { t: 'Compute nJ', n: 1 }, { t: 'Movement nJ', n: 1 }, { t: 'Static nJ', n: 1 }, { t: 'Total nJ', n: 1 }, { t: 'EDP nJ·ns', n: 1 }], rows) +
    `<p class="small muted" style="margin-top:8px">Green = best in column. Presets use their default values. ${bad ? `<span class="status bad">Note: ${esc(bad.r.s.error)}</span>` : ''}</p>`;
};
$('btnSerial').onclick = () => {
  const v = runFresh(cfg);
  if (v.error) { out.innerHTML = `<p class="status bad">${v.error}</p>`; return; }
  const sr = runFresh(cfg, { serialize: true });
  if (sr.error) { out.innerHTML = `<p class="status bad">${sr.error}</p>`; return; }
  const same = JSON.stringify(v.m.output) === JSON.stringify(sr.m.output);
  const row = (name, x) => `<tr><td>${name}</td><td class="num">${fmtNum(x.s.bundles)}</td><td class="num">${fmtNum(x.s.ops)}</td><td class="num">${fmtNum(x.s.cycles)}</td><td class="num">${fmtNum(x.s.opsPerCycle, 2)}</td></tr>`;
  out.innerHTML = table(['Mode', { t: 'Bundles', n: 1 }, { t: 'Instructions', n: 1 }, { t: 'Cycles', n: 1 }, { t: 'Instr / cycle', n: 1 }], [row('VLIW bundles (as written)', v), row('Serialized (one instruction per bundle)', sr)]) +
    `<p style="margin-top:10px">Speed-up from bundling: <b>${fmtNum(sr.s.cycles / v.s.cycles, 2)}&times;</b> (${presetKey === 'custom' ? 'custom parameters' : PRESETS[presetKey].name}).</p>` +
    (same ? '<p class="small muted">Both versions printed the same output.</p>'
      : '<p class="small status bad">The outputs differ: some bundle relies on read-before-write (e.g. a swap), so serializing changes the meaning. Check the assembler warnings.</p>');
};
$('btnSweep').onclick = () => {
  const ref = runFresh(makeConfig('stacked'));
  if (ref.error) { out.innerHTML = `<p class="status bad">${ref.error}</p>`; return; }
  const powers = [0, 5, 10, 25, 50, 100, 200];
  const rows = powers.map((p) => {
    const r = runFresh(makeConfig('photonic', { staticPowerMw: p }));
    const ratio = r.s.energyPj.total / ref.s.energyPj.total;
    return `<tr><td class="num">${p}</td><td class="num">${fmtNum(r.s.cycles)}</td><td class="num">${fmtNum(r.s.energyPj.static / 1000, 3)}</td><td class="num">${fmtNum(r.s.energyPj.total / 1000, 3)}</td><td class="num ${ratio <= 1 ? 'best' : ''}">${fmtNum(ratio, 2)}&times;</td></tr>`;
  });
  out.innerHTML = `<p class="small muted" style="margin-top:0">Photonic preset with different always-on laser power, compared with the 3D-stacked preset (${fmtNum(ref.s.energyPj.total / 1000, 3)} nJ, ${fmtNum(ref.s.cycles)} cycles). This is hypothesis H2 on the <a href="research.html#h2">research page</a>.</p>` +
    table([{ t: 'Laser mW', n: 1 }, { t: 'Cycles', n: 1 }, { t: 'Static nJ', n: 1 }, { t: 'Total nJ', n: 1 }, { t: 'vs stacked', n: 1 }], rows);
};

/* ---------------- examples & sharing ---------------- */
const exSel = $('example');
exSel.innerHTML = '<option value="">Load an example…</option>' + EXAMPLES.map((e) => `<option value="${e.id}">${esc(e.title)}</option>`).join('');
function loadExample(id) {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) return;
  srcEl.value = ex.source;
  $('exSummary').textContent = ex.summary;
  exSel.value = id;
  dirty = true;
  store.set('lumina.src', srcEl.value);
  assembleNow();
}
exSel.onchange = (e) => { if (e.target.value) loadExample(e.target.value); };
$('btnShare').onclick = async () => {
  const url = `${location.origin}${location.pathname}#code=${b64e(srcEl.value)}`;
  try {
    await navigator.clipboard.writeText(url);
    log('Link copied: anyone who opens it gets this program.', 's');
  } catch {
    log(`Copy this link: ${url}`, 'i');
  }
};

/* ---------------- boot ---------------- */
(function boot() {
  const savedPreset = store.get('lumina.preset');
  if (savedPreset && PRESETS[savedPreset]) { presetKey = savedPreset; cfg = makeConfig(presetKey); }
  presetOptions();
  fillCfg();
  const h = location.hash.slice(1);
  if (h.startsWith('code=')) {
    try {
      srcEl.value = b64d(h.slice(5));
      $('exSummary').textContent = 'shared program';
      assembleNow();
      return;
    } catch { /* fall through */ }
  }
  if (h && EXAMPLES.some((e) => e.id === h)) { loadExample(h); return; }
  const saved = store.get('lumina.src');
  if (saved && saved.trim()) { srcEl.value = saved; $('exSummary').textContent = 'your last program'; assembleNow(); return; }
  loadExample(EXAMPLES[0].id);
}());
