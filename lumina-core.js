/*
 * Lumina ISA v0.1 — reference assembler and cycle-level simulator
 * Author: Saleh Khaled Saleh Alzhrani
 *
 * This file is the single source of truth for the instruction set:
 * the ISA reference page, the assembler and the simulator all read
 * the INSTRUCTIONS table below.
 *
 * Model summary
 *  - 64-bit fixed-length instruction words
 *  - up to 4 instructions per VLIW bundle (Parallel flag chains them)
 *  - 32 x 64-bit scalar registers (r0 = 0), 32 x 512-bit vector registers
 *    (16 lanes x 32-bit, int or f32 view), 8 predicate registers (p0 = true)
 *  - in-order issue with a register scoreboard (interlocks are counted as stalls)
 *  - memory system and interconnect are parameters (planar / 3D-stacked / photonic)
 */

export const VERSION = '0.1.0';
export const LANES = 16;
export const VBYTES = 64;
export const MEM_SIZE = 64 * 1024;
export const IMM_BITS = 20;
export const IMM_MIN = -(1 << (IMM_BITS - 1));
export const IMM_MAX = (1 << (IMM_BITS - 1)) - 1;
export const FULL_MASK = 0xffff;

export const CLASSES = ['scalar', 'vector', 'memory', 'control'];

/* Operand formats: syntax shown in the docs */
export const FORMATS = {
  R3: 'rd, rs1, rs2',
  RI: 'rd, rs1, imm',
  LI: 'rd, imm',
  R2: 'rd, rs1',
  P3: 'pd, rs1, rs2',
  V3: 'vd, va, vb',
  V2: 'vd, va',
  V1D: 'vd',
  VR: 'vd, rs1',
  RVI: 'rd, va, lane',
  VRI: 'vd, rs1, lane',
  RV: 'rd, va',
  M_LD: 'rd, imm(rs1)',
  M_ST: 'rs2, imm(rs1)',
  M_VLD: 'vd, imm(rs1)',
  M_VST: 'vs, imm(rs1)',
  M_VLDS: 'vd, (rs1)+',
  M_VSTS: 'vs, (rs1)+',
  B: 'rs1, rs2, label',
  J: 'label',
  N: '',
  PR: 'rs1',
  PV: 'va',
};
const ARGC = {
  R3: 3, RI: 3, LI: 2, R2: 2, P3: 3, V3: 3, V2: 2, V1D: 1, VR: 2, RVI: 3, VRI: 3, RV: 2,
  M_LD: 2, M_ST: 2, M_VLD: 2, M_VST: 2, M_VLDS: 2, M_VSTS: 2, B: 3, J: 1, N: 0, PR: 1, PV: 1,
};

/*
 * Functional units. group decides bundle slots:
 *   S = scalar (max 2), V = vector (max 1), M = memory (max 1),
 *   C = control flow (max 1, must be last), null = free (debug / nop)
 */
export const UNITS = {
  alu:  { group: 'S', lat: 1,  pj: 0.5, label: 'Scalar ALU' },
  mul:  { group: 'S', lat: 3,  pj: 2,   label: 'Scalar multiplier' },
  div:  { group: 'S', lat: 12, pj: 8,   label: 'Scalar divider' },
  vec:  { group: 'V', lat: 2,  pj: 8,   label: 'Vector ALU (16 lanes)' },
  vmul: { group: 'V', lat: 4,  pj: 20,  label: 'Vector multiply / FMA' },
  vred: { group: 'V', lat: 3,  pj: 6,   label: 'Vector reduction' },
  mem:  { group: 'M', lat: 0,  pj: 5,   label: 'Scalar memory' },
  vmem: { group: 'M', lat: 0,  pj: 20,  label: 'Vector memory' },
  br:   { group: 'C', lat: 1,  pj: 0.3, label: 'Branch unit' },
  sys:  { group: null, lat: 1, pj: 0.1, label: 'System' },
  dbg:  { group: null, lat: 0, pj: 0,   label: 'Debug (free)' },
};

/* [name, class, format, unit, description] */
const DEFS = [
  // ---- scalar
  ['ADD', 'scalar', 'R3', 'alu', 'rd = rs1 + rs2'],
  ['SUB', 'scalar', 'R3', 'alu', 'rd = rs1 - rs2'],
  ['AND', 'scalar', 'R3', 'alu', 'rd = rs1 & rs2'],
  ['OR', 'scalar', 'R3', 'alu', 'rd = rs1 | rs2'],
  ['XOR', 'scalar', 'R3', 'alu', 'rd = rs1 ^ rs2'],
  ['SHL', 'scalar', 'R3', 'alu', 'rd = rs1 << (rs2 & 63)'],
  ['SHR', 'scalar', 'R3', 'alu', 'rd = rs1 >> (rs2 & 63), logical'],
  ['SRA', 'scalar', 'R3', 'alu', 'rd = rs1 >> (rs2 & 63), arithmetic'],
  ['SLT', 'scalar', 'R3', 'alu', 'rd = (rs1 < rs2) ? 1 : 0, signed'],
  ['MUL', 'scalar', 'R3', 'mul', 'rd = rs1 * rs2 (low 64 bits)'],
  ['DIV', 'scalar', 'R3', 'div', 'rd = rs1 / rs2, signed, toward zero (x/0 = -1)'],
  ['REM', 'scalar', 'R3', 'div', 'rd = rs1 % rs2, signed (x%0 = x)'],
  ['ADDI', 'scalar', 'RI', 'alu', 'rd = rs1 + imm'],
  ['ANDI', 'scalar', 'RI', 'alu', 'rd = rs1 & imm'],
  ['ORI', 'scalar', 'RI', 'alu', 'rd = rs1 | imm'],
  ['XORI', 'scalar', 'RI', 'alu', 'rd = rs1 ^ imm'],
  ['SHLI', 'scalar', 'RI', 'alu', 'rd = rs1 << imm'],
  ['SHRI', 'scalar', 'RI', 'alu', 'rd = rs1 >> imm, logical'],
  ['SRAI', 'scalar', 'RI', 'alu', 'rd = rs1 >> imm, arithmetic'],
  ['SLTI', 'scalar', 'RI', 'alu', 'rd = (rs1 < imm) ? 1 : 0'],
  ['LI', 'scalar', 'LI', 'alu', 'rd = sign-extended 20-bit immediate (or label address)'],
  ['MOV', 'scalar', 'R2', 'alu', 'rd = rs1'],
  ['PEQ', 'scalar', 'P3', 'alu', 'pd = (rs1 == rs2)'],
  ['PNE', 'scalar', 'P3', 'alu', 'pd = (rs1 != rs2)'],
  ['PLT', 'scalar', 'P3', 'alu', 'pd = (rs1 < rs2), signed'],
  ['PGE', 'scalar', 'P3', 'alu', 'pd = (rs1 >= rs2), signed'],
  // ---- vector (16 lanes x 32 bit; lane mask applies to the destination)
  ['VADD', 'vector', 'V3', 'vec', 'vd[i] = va[i] + vb[i] (int32)'],
  ['VSUB', 'vector', 'V3', 'vec', 'vd[i] = va[i] - vb[i] (int32)'],
  ['VAND', 'vector', 'V3', 'vec', 'vd[i] = va[i] & vb[i]'],
  ['VOR', 'vector', 'V3', 'vec', 'vd[i] = va[i] | vb[i]'],
  ['VXOR', 'vector', 'V3', 'vec', 'vd[i] = va[i] ^ vb[i]'],
  ['VMUL', 'vector', 'V3', 'vmul', 'vd[i] = va[i] * vb[i] (int32, low bits)'],
  ['VMAC', 'vector', 'V3', 'vmul', 'vd[i] += va[i] * vb[i] (int32)'],
  ['VFADD', 'vector', 'V3', 'vec', 'vd[i] = va[i] + vb[i] (f32)'],
  ['VFSUB', 'vector', 'V3', 'vec', 'vd[i] = va[i] - vb[i] (f32)'],
  ['VFMUL', 'vector', 'V3', 'vmul', 'vd[i] = va[i] * vb[i] (f32)'],
  ['VFMA', 'vector', 'V3', 'vmul', 'vd[i] += va[i] * vb[i] (f32)'],
  ['VMOV', 'vector', 'V2', 'vec', 'vd[i] = va[i]'],
  ['VCVTF', 'vector', 'V2', 'vec', 'vd[i] = float(va[i]) (int32 to f32)'],
  ['VCVTI', 'vector', 'V2', 'vec', 'vd[i] = int(va[i]) (f32 to int32, truncate)'],
  ['VLANEID', 'vector', 'V1D', 'vec', 'vd[i] = i'],
  ['VBCAST', 'vector', 'VR', 'vec', 'vd[i] = low 32 bits of rs1 (broadcast)'],
  ['VEXT', 'vector', 'RVI', 'vec', 'rd = va[lane] (sign-extended)'],
  ['VINS', 'vector', 'VRI', 'vec', 'vd[lane] = low 32 bits of rs1'],
  ['VREDSUM', 'vector', 'RV', 'vred', 'rd = sum of va[i] over active lanes (int)'],
  ['VFREDSUM', 'vector', 'V2', 'vred', 'vd[0] = sum of va[i] over active lanes (f32)'],
  // ---- memory (little-endian, byte addressed, 64 KiB)
  ['LD', 'memory', 'M_LD', 'mem', 'rd = mem64[rs1 + imm]'],
  ['LW', 'memory', 'M_LD', 'mem', 'rd = sign-extended mem32[rs1 + imm]'],
  ['ST', 'memory', 'M_ST', 'mem', 'mem64[rs1 + imm] = rs2'],
  ['SW', 'memory', 'M_ST', 'mem', 'mem32[rs1 + imm] = low 32 bits of rs2'],
  ['VLD', 'memory', 'M_VLD', 'vmem', 'vd = 64 bytes at rs1 + imm (active lanes)'],
  ['VST', 'memory', 'M_VST', 'vmem', '64 bytes at rs1 + imm = vs (active lanes)'],
  ['VLD.S', 'memory', 'M_VLDS', 'vmem', 'Streaming load: vd = 64 bytes at rs1, then rs1 += 64'],
  ['VST.S', 'memory', 'M_VSTS', 'vmem', 'Streaming store: 64 bytes at rs1 = vs, then rs1 += 64'],
  ['FENCE', 'memory', 'N', 'mem', 'Order memory operations (no-op in this in-order model)'],
  // ---- control
  ['BEQ', 'control', 'B', 'br', 'if rs1 == rs2 jump to label'],
  ['BNE', 'control', 'B', 'br', 'if rs1 != rs2 jump to label'],
  ['BLT', 'control', 'B', 'br', 'if rs1 < rs2 jump to label (signed)'],
  ['BGE', 'control', 'B', 'br', 'if rs1 >= rs2 jump to label (signed)'],
  ['JMP', 'control', 'J', 'br', 'jump to label'],
  ['CALL', 'control', 'J', 'br', 'r31 = return bundle; jump to label'],
  ['RET', 'control', 'N', 'br', 'jump to bundle in r31'],
  ['HALT', 'control', 'N', 'br', 'stop the machine'],
  ['NOP', 'control', 'N', 'sys', 'do nothing (takes no slot)'],
  ['SYNC', 'control', 'N', 'sys', 'core barrier (single-core model: no effect)'],
  ['PRINT', 'control', 'PR', 'dbg', 'debug: print rs1 to the console (no timing cost)'],
  ['VPRINT', 'control', 'PV', 'dbg', 'debug: print va as int32 lanes'],
  ['VPRINTF', 'control', 'PV', 'dbg', 'debug: print va as f32 lanes'],
];

const CONTROL_FLOW = new Set(['BEQ', 'BNE', 'BLT', 'BGE', 'JMP', 'CALL', 'RET', 'HALT']);

export const INSTRUCTIONS = (() => {
  const counters = { scalar: 0, vector: 0, memory: 0, control: 0 };
  return DEFS.map(([name, cls, fmt, unit, desc]) => ({
    name, cls, fmt, unit, desc,
    clsId: CLASSES.indexOf(cls),
    opcode: counters[cls]++,
    syntax: FORMATS[fmt],
    group: CONTROL_FLOW.has(name) ? 'C' : UNITS[unit].group,
    vectorish: cls === 'vector' || unit === 'vmem',
  }));
})();
const BY_NAME = Object.fromEntries(INSTRUCTIONS.map((d) => [d.name, d]));
const BY_CODE = Object.fromEntries(INSTRUCTIONS.map((d) => [`${d.clsId}:${d.opcode}`, d]));

/* ------------------------------------------------------------------ */
/* Memory-system presets (illustrative defaults — edit them freely)    */
/* ------------------------------------------------------------------ */
export const PRESETS = {
  planar: {
    name: 'Planar electrical (baseline)',
    note: 'Cache beside the core, long copper wires.',
    clockGHz: 4.0, memLatency: 20, linkBitsPerCycle: 128, linkPjPerBit: 2.0,
    staticPowerMw: 0, branchPenalty: 2,
  },
  stacked: {
    name: '3D-stacked memory (TSV)',
    note: 'Memory die on top of logic, short vertical links.',
    clockGHz: 4.0, memLatency: 8, linkBitsPerCycle: 512, linkPjPerBit: 0.3,
    staticPowerMw: 0, branchPenalty: 2,
  },
  photonic: {
    name: 'Electro-photonic link (Lumina)',
    note: 'WDM optical link: high bandwidth, but E/O conversion latency and always-on laser power.',
    clockGHz: 4.0, memLatency: 10, linkBitsPerCycle: 1024, linkPjPerBit: 0.5,
    staticPowerMw: 50, branchPenalty: 2,
  },
};

export function makeConfig(presetKey = 'stacked', overrides = {}) {
  const base = PRESETS[presetKey] || PRESETS.stacked;
  const units = {};
  for (const [k, u] of Object.entries(UNITS)) units[k] = { lat: u.lat, pj: u.pj };
  const cfg = { preset: presetKey, ...base, units, ...overrides };
  if (overrides.units) {
    for (const [k, u] of Object.entries(overrides.units)) cfg.units[k] = { ...units[k], ...u };
  }
  return cfg;
}

/* ------------------------------------------------------------------ */
/* Encoding                                                            */
/*  63-58 opcode | 57-56 class | 55 P | 54-51 pred | 50-46 rd |        */
/*  45-41 rs1 | 40-36 rs2 | 35-20 lane mask | 19-0 imm20               */
/* ------------------------------------------------------------------ */
export const FIELDS = [
  { name: 'opcode', hi: 63, lo: 58, desc: 'Operation within the class' },
  { name: 'class', hi: 57, lo: 56, desc: '00 scalar, 01 vector, 10 memory, 11 control (Op-Mode)' },
  { name: 'P', hi: 55, lo: 55, desc: 'Parallel flag: 1 = next instruction is in the same bundle' },
  { name: 'pred', hi: 54, lo: 51, desc: 'Predicate: bit 3 = negate, bits 2-0 = p0..p7 (p0 = always)' },
  { name: 'rd', hi: 50, lo: 46, desc: 'Destination register' },
  { name: 'rs1', hi: 45, lo: 41, desc: 'Source 1 / base address' },
  { name: 'rs2', hi: 40, lo: 36, desc: 'Source 2 / store value' },
  { name: 'mask', hi: 35, lo: 20, desc: 'Lane mask for the 16 vector lanes' },
  { name: 'imm', hi: 19, lo: 0, desc: 'Signed 20-bit immediate / branch offset (bundles)' },
];

export function encode(ins) {
  let w = 0n;
  w |= BigInt(ins.def.opcode & 63) << 58n;
  w |= BigInt(ins.def.clsId & 3) << 56n;
  w |= BigInt(ins.parallel ? 1 : 0) << 55n;
  w |= BigInt(((ins.pred.neg ? 8 : 0) | ins.pred.reg) & 15) << 51n;
  w |= BigInt(ins.rd & 31) << 46n;
  w |= BigInt(ins.rs1 & 31) << 41n;
  w |= BigInt(ins.rs2 & 31) << 36n;
  w |= BigInt(ins.mask & 0xffff) << 20n;
  w |= BigInt(ins.imm & 0xfffff);
  return BigInt.asUintN(64, w);
}

export function decode(word) {
  const f = (hi, lo) => Number((word >> BigInt(lo)) & ((1n << BigInt(hi - lo + 1)) - 1n));
  const opcode = f(63, 58), cls = f(57, 56), pred = f(54, 51);
  const rawImm = f(19, 0);
  return {
    def: BY_CODE[`${cls}:${opcode}`] || null,
    opcode, cls, parallel: f(55, 55) === 1,
    pred: { reg: pred & 7, neg: (pred & 8) !== 0 },
    rd: f(50, 46), rs1: f(45, 41), rs2: f(40, 36), mask: f(35, 20),
    imm: rawImm & 0x80000 ? rawImm - 0x100000 : rawImm,
  };
}

export function hex64(w) {
  return BigInt.asUintN(64, w).toString(16).padStart(16, '0').toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Assembler                                                           */
/* ------------------------------------------------------------------ */
const REG_ALIASES = { zero: 0, sp: 30, ra: 31 };
function regNum(tok, prefix, max) {
  const t = tok.trim().toLowerCase();
  if (prefix === 'r' && t in REG_ALIASES) return REG_ALIASES[t];
  const m = new RegExp(`^${prefix}(\\d+)$`).exec(t);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n <= max ? n : null;
}
function isRegName(name) {
  return regNum(name, 'r', 31) !== null || regNum(name, 'v', 31) !== null || regNum(name, 'p', 7) !== null;
}
function stripComment(line) {
  let out = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === ';') break;
    if (c === '/' && line[i + 1] === '/') break;
    out += c;
  }
  return out;
}
function splitArgs(s) {
  return s.split(',').map((a) => a.trim()).filter((a, i, arr) => a.length || i < arr.length - 1);
}

const DATA_DIRS = {
  '.byte': 1, '.i32': 4, '.word': 4, '.f32': 4, '.float': 4, '.i64': 8, '.dword': 8,
  '.space': 1, '.fill': 4, '.ffill': 4, '.iseq': 4, '.fseq': 4,
};

export function assemble(source, opts = {}) {
  const errors = [];
  const warnings = [];
  const err = (line, msg) => errors.push({ line, msg });
  const warn = (line, msg) => warnings.push({ line, msg });
  const symbols = new Map();

  const evalInt = (tok, line) => {
    const t = String(tok).trim();
    let m = /^([+-]?)\s*(0x[0-9a-f_]+|0b[01_]+|\d[\d_]*)$/i.exec(t);
    if (m) {
      const body = m[2].replace(/_/g, '').toLowerCase();
      let v;
      if (body.startsWith('0x')) v = parseInt(body.slice(2), 16);
      else if (body.startsWith('0b')) v = parseInt(body.slice(2), 2);
      else v = parseInt(body, 10);
      return m[1] === '-' ? -v : v;
    }
    m = /^'(.)'$/.exec(t);
    if (m) return m[1].charCodeAt(0);
    m = /^([A-Za-z_]\w*)\s*(?:([+-])\s*(.+))?$/.exec(t);
    if (m) {
      const sym = symbols.get(m[1]);
      if (!sym) { err(line, `Unknown symbol "${m[1]}"`); return 0; }
      let v = sym.value;
      if (m[2]) {
        const o = evalInt(m[3], line);
        v = m[2] === '+' ? v + o : v - o;
      }
      return v;
    }
    err(line, `Cannot read the value "${t}"`);
    return 0;
  };
  const evalFloat = (tok, line) => {
    const t = String(tok).trim();
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return parseFloat(t);
    return evalInt(t, line);
  };
  const define = (name, value, kind, line) => {
    if (isRegName(name)) return err(line, `"${name}" is a register name and cannot be used as a symbol`);
    if (BY_NAME[name.toUpperCase()]) return err(line, `"${name}" is an instruction name and cannot be used as a symbol`);
    if (symbols.has(name)) return err(line, `Symbol "${name}" is defined twice (first on line ${symbols.get(name).line})`);
    symbols.set(name, { value, kind, line });
  };

  /* ---------- pass 1: layout ---------- */
  const lines = String(source).split(/\r?\n/);
  const textBundles = [];
  const dataItems = [];
  let section = 'text';
  let dataAddr = 0x1000;

  for (let n = 0; n < lines.length; n++) {
    const ln = n + 1;
    let s = stripComment(lines[n]).trim();
    if (!s) continue;
    const labels = [];
    let m;
    while ((m = /^([A-Za-z_]\w*)\s*:\s*/.exec(s))) {
      labels.push(m[1]);
      s = s.slice(m[0].length);
    }
    const defineLabels = (value, kind) => labels.forEach((l) => define(l, value, kind, ln));

    if (!s) {
      if (section === 'text') defineLabels(textBundles.length, 'text');
      else defineLabels(dataAddr, 'data');
      continue;
    }

    if (s.startsWith('.')) {
      const sp = s.search(/\s/);
      const dir = (sp < 0 ? s : s.slice(0, sp)).toLowerCase();
      const rest = sp < 0 ? '' : s.slice(sp + 1).trim();
      if (dir === '.text') { section = 'text'; defineLabels(textBundles.length, 'text'); continue; }
      if (dir === '.data') {
        section = 'data';
        if (rest) dataAddr = evalInt(rest, ln);
        defineLabels(dataAddr, 'data');
        continue;
      }
      if (dir === '.org') { dataAddr = evalInt(rest, ln); defineLabels(dataAddr, 'data'); continue; }
      if (dir === '.align') {
        const a = evalInt(rest, ln);
        if (a > 0) dataAddr = Math.ceil(dataAddr / a) * a;
        defineLabels(dataAddr, 'data');
        continue;
      }
      if (dir === '.equ' || dir === '.set') {
        const mm = /^([A-Za-z_]\w*)\s*(?:,|\s)\s*(.+)$/.exec(rest);
        if (!mm) { err(ln, 'Use: .equ NAME, value'); continue; }
        define(mm[1], evalInt(mm[2], ln), 'equ', ln);
        continue;
      }
      if (dir === '.global' || dir === '.globl') continue;
      if (dir in DATA_DIRS) {
        if (section !== 'data') { err(ln, `${dir} is only allowed in the .data section`); continue; }
        const args = splitArgs(rest);
        const unit = DATA_DIRS[dir];
        const natural = dir === '.space' ? 1 : unit;
        if (dataAddr % natural) dataAddr += natural - (dataAddr % natural);
        defineLabels(dataAddr, 'data');
        let count;
        if (dir === '.space') count = evalInt(args[0] ?? '0', ln);
        else if (dir === '.fill' || dir === '.ffill') count = evalInt(args[0] ?? '0', ln);
        else if (dir === '.iseq' || dir === '.fseq') count = evalInt(args[2] ?? '0', ln);
        else count = args.length;
        if (count < 0) { err(ln, 'Negative size'); count = 0; }
        dataItems.push({ dir, args, addr: dataAddr, count, line: ln });
        dataAddr += count * unit;
        continue;
      }
      err(ln, `Unknown directive ${dir}`);
      continue;
    }

    if (section !== 'text') { err(ln, 'Instructions must be in the .text section'); continue; }
    defineLabels(textBundles.length, 'text');
    const ops = s.split('||').map((t) => t.trim());
    if (ops.some((t) => !t)) { err(ln, 'Empty slot in bundle (check the || separators)'); continue; }
    if (opts.serialize) ops.forEach((t) => textBundles.push({ line: ln, ops: [{ text: t, line: ln }] }));
    else textBundles.push({ line: ln, ops: ops.map((t) => ({ text: t, line: ln })) });
  }

  /* ---------- pass 2: instructions ---------- */
  const reqR = (tok, line) => {
    const r = regNum(tok ?? '', 'r', 31);
    if (r === null) err(line, `Expected a scalar register (r0-r31), got "${tok ?? ''}"`);
    return r ?? 0;
  };
  const reqV = (tok, line) => {
    const r = regNum(tok ?? '', 'v', 31);
    if (r === null) err(line, `Expected a vector register (v0-v31), got "${tok ?? ''}"`);
    return r ?? 0;
  };
  const reqP = (tok, line) => {
    const r = regNum(tok ?? '', 'p', 7);
    if (r === null) err(line, `Expected a predicate register (p1-p7), got "${tok ?? ''}"`);
    else if (r === 0) err(line, 'p0 is hard-wired to true and cannot be written');
    return r ?? 0;
  };
  const immChk = (v, line, what = 'Immediate') => {
    if (v < IMM_MIN || v > IMM_MAX) {
      err(line, `${what} ${v} does not fit in 20 bits (${IMM_MIN}..${IMM_MAX}); build it with LI + SHLI + ORI`);
      return 0;
    }
    return v;
  };
  const memOp = (tok, line) => {
    const m = /^(.*)\(\s*([\w]+)\s*\)$/.exec((tok ?? '').trim());
    if (!m) { err(line, `Expected a memory operand like 8(r1), got "${tok ?? ''}"`); return { imm: 0, base: 0 }; }
    return { imm: m[1].trim() ? immChk(evalInt(m[1], line), line, 'Offset') : 0, base: reqR(m[2], line) };
  };
  const streamOp = (tok, line) => {
    const m = /^\(\s*([\w]+)\s*\)\s*\+$/.exec((tok ?? '').trim());
    if (!m) { err(line, `Expected a streaming operand like (r1)+, got "${tok ?? ''}"`); return 0; }
    return reqR(m[1], line);
  };
  const target = (tok, line, bi) => {
    const t = (tok ?? '').trim();
    const sym = symbols.get(t);
    if (sym && sym.kind !== 'text') err(line, `"${t}" is not a code label`);
    const v = evalInt(t, line);
    return immChk(v - bi, line, 'Branch offset');
  };

  function parseOp(text, line, bi) {
    let t = text;
    const pred = { reg: 0, neg: false };
    let m = /^\(\s*(!?)\s*p([0-7])\s*\)\s*/i.exec(t);
    if (m) {
      pred.reg = parseInt(m[2], 10);
      pred.neg = m[1] === '!';
      t = t.slice(m[0].length);
    }
    let mask = null;
    m = /@\s*([^\s,@]+)\s*$/.exec(t);
    if (m) {
      mask = evalInt(m[1], line);
      t = t.slice(0, m.index).trim();
    }
    const sp = t.search(/\s/);
    const mn = (sp < 0 ? t : t.slice(0, sp)).toUpperCase();
    const rest = sp < 0 ? '' : t.slice(sp + 1).trim();
    const def = BY_NAME[mn];
    if (!def) {
      const close = INSTRUCTIONS.filter((d) => d.name.startsWith(mn.slice(0, 2))).map((d) => d.name).slice(0, 5);
      err(line, `Unknown instruction "${mn}"${close.length ? ` (did you mean ${close.join(', ')}?)` : ''}`);
      return null;
    }
    const args = rest ? splitArgs(rest) : [];
    const want = ARGC[def.fmt];
    if (args.length !== want) {
      err(line, `${def.name} takes ${want} operand${want === 1 ? '' : 's'}: ${def.name} ${def.syntax}`.trim());
      return null;
    }
    if (mask !== null && !def.vectorish) err(line, `Lane masks (@...) only apply to vector instructions, not ${def.name}`);
    if (mask !== null && (mask < 0 || mask > 0xffff)) { err(line, 'Lane mask must be 16 bits (0x0000-0xFFFF)'); mask = FULL_MASK; }
    const ins = {
      def, name: def.name, rd: 0, rs1: 0, rs2: 0, imm: 0,
      mask: def.vectorish ? (mask ?? FULL_MASK) : 0,
      pred, line, src: text.trim(),
    };
    const a = args;
    switch (def.fmt) {
      case 'R3': ins.rd = reqR(a[0], line); ins.rs1 = reqR(a[1], line); ins.rs2 = reqR(a[2], line); break;
      case 'RI': ins.rd = reqR(a[0], line); ins.rs1 = reqR(a[1], line); ins.imm = immChk(evalInt(a[2], line), line); break;
      case 'LI': ins.rd = reqR(a[0], line); ins.imm = immChk(evalInt(a[1], line), line); break;
      case 'R2': ins.rd = reqR(a[0], line); ins.rs1 = reqR(a[1], line); break;
      case 'P3': ins.rd = reqP(a[0], line); ins.rs1 = reqR(a[1], line); ins.rs2 = reqR(a[2], line); break;
      case 'V3': ins.rd = reqV(a[0], line); ins.rs1 = reqV(a[1], line); ins.rs2 = reqV(a[2], line); break;
      case 'V2': ins.rd = reqV(a[0], line); ins.rs1 = reqV(a[1], line); break;
      case 'V1D': ins.rd = reqV(a[0], line); break;
      case 'VR': ins.rd = reqV(a[0], line); ins.rs1 = reqR(a[1], line); break;
      case 'RVI': case 'VRI': {
        if (def.fmt === 'RVI') { ins.rd = reqR(a[0], line); ins.rs1 = reqV(a[1], line); }
        else { ins.rd = reqV(a[0], line); ins.rs1 = reqR(a[1], line); }
        const lane = evalInt(a[2], line);
        if (lane < 0 || lane >= LANES) err(line, `Lane must be 0..${LANES - 1}`);
        ins.imm = lane & 15;
        break;
      }
      case 'RV': ins.rd = reqR(a[0], line); ins.rs1 = reqV(a[1], line); break;
      case 'M_LD': { ins.rd = reqR(a[0], line); const mo = memOp(a[1], line); ins.rs1 = mo.base; ins.imm = mo.imm; break; }
      case 'M_ST': { ins.rs2 = reqR(a[0], line); const mo = memOp(a[1], line); ins.rs1 = mo.base; ins.imm = mo.imm; break; }
      case 'M_VLD': { ins.rd = reqV(a[0], line); const mo = memOp(a[1], line); ins.rs1 = mo.base; ins.imm = mo.imm; break; }
      case 'M_VST': { ins.rs2 = reqV(a[0], line); const mo = memOp(a[1], line); ins.rs1 = mo.base; ins.imm = mo.imm; break; }
      case 'M_VLDS': ins.rd = reqV(a[0], line); ins.rs1 = streamOp(a[1], line); break;
      case 'M_VSTS': ins.rs2 = reqV(a[0], line); ins.rs1 = streamOp(a[1], line); break;
      case 'B': ins.rs1 = reqR(a[0], line); ins.rs2 = reqR(a[1], line); ins.imm = target(a[2], line, bi); break;
      case 'J': ins.imm = target(a[0], line, bi); break;
      case 'PR': ins.rs1 = reqR(a[0], line); break;
      case 'PV': ins.rs1 = reqV(a[0], line); break;
      default: break;
    }
    computeDeps(ins);
    return ins;
  }

  const bundles = [];
  textBundles.forEach((tb, bi) => {
    const ops = [];
    for (const op of tb.ops) {
      const ins = parseOp(op.text, op.line, bi);
      if (ins) ops.push(ins);
    }
    validateBundle(ops, tb.line, err, warn);
    ops.forEach((ins, k) => {
      ins.parallel = k < ops.length - 1;
      ins.bundle = bi;
      ins.slot = k;
      ins.word = encode(ins);
    });
    bundles.push(ops);
  });

  /* ---------- pass 2: data ---------- */
  const dataImage = new Uint8Array(MEM_SIZE);
  const dv = new DataView(dataImage.buffer);
  const dataRanges = [];
  for (const it of dataItems) {
    const unit = DATA_DIRS[it.dir];
    const size = it.count * unit;
    if (it.addr < 0 || it.addr + size > MEM_SIZE) {
      err(it.line, `Data at 0x${it.addr.toString(16)} (+${size} bytes) is outside the 64 KiB memory`);
      continue;
    }
    const a = it.addr;
    const args = it.args;
    switch (it.dir) {
      case '.byte': args.forEach((x, i) => dv.setUint8(a + i, evalInt(x, it.line) & 0xff)); break;
      case '.i32': case '.word': args.forEach((x, i) => dv.setInt32(a + 4 * i, evalInt(x, it.line) | 0, true)); break;
      case '.f32': case '.float': args.forEach((x, i) => dv.setFloat32(a + 4 * i, evalFloat(x, it.line), true)); break;
      case '.i64': case '.dword': args.forEach((x, i) => dv.setBigInt64(a + 8 * i, BigInt(Math.trunc(evalInt(x, it.line))), true)); break;
      case '.space': break;
      case '.fill': { const v = evalInt(args[1] ?? '0', it.line) | 0; for (let i = 0; i < it.count; i++) dv.setInt32(a + 4 * i, v, true); break; }
      case '.ffill': { const v = evalFloat(args[1] ?? '0', it.line); for (let i = 0; i < it.count; i++) dv.setFloat32(a + 4 * i, v, true); break; }
      case '.iseq': { const s0 = evalInt(args[0], it.line), st = evalInt(args[1], it.line); for (let i = 0; i < it.count; i++) dv.setInt32(a + 4 * i, (s0 + st * i) | 0, true); break; }
      case '.fseq': { const s0 = evalFloat(args[0], it.line), st = evalFloat(args[1], it.line); for (let i = 0; i < it.count; i++) dv.setFloat32(a + 4 * i, s0 + st * i, true); break; }
      default: break;
    }
    dataRanges.push({ addr: a, size, line: it.line, dir: it.dir });
  }

  if (bundles.length === 0 && errors.length === 0) err(1, 'The program has no instructions');
  const hasHalt = bundles.some((b) => b.some((i) => i.name === 'HALT'));
  if (bundles.length && !hasHalt) warn(textBundles[textBundles.length - 1].line, 'No HALT instruction: the program will run off the end');

  errors.sort((x, y) => x.line - y.line);
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    program: { bundles, dataImage, dataRanges, symbols: Object.fromEntries(symbols), serialized: !!opts.serialize },
  };
}

function computeDeps(ins) {
  const S = [];
  const D = [];
  const fmt = ins.def.fmt;
  const masked = ins.mask !== FULL_MASK;
  const r = (i) => ['r', i];
  const v = (i) => ['v', i];
  switch (fmt) {
    case 'R3': D.push(r(ins.rd)); S.push(r(ins.rs1), r(ins.rs2)); break;
    case 'RI': D.push(r(ins.rd)); S.push(r(ins.rs1)); break;
    case 'LI': D.push(r(ins.rd)); break;
    case 'R2': D.push(r(ins.rd)); S.push(r(ins.rs1)); break;
    case 'P3': D.push(['p', ins.rd]); S.push(r(ins.rs1), r(ins.rs2)); break;
    case 'V3': D.push(v(ins.rd)); S.push(v(ins.rs1), v(ins.rs2)); if (masked || ins.name === 'VMAC' || ins.name === 'VFMA') S.push(v(ins.rd)); break;
    case 'V2': D.push(v(ins.rd)); S.push(v(ins.rs1)); if (masked || ins.name === 'VFREDSUM') S.push(v(ins.rd)); break;
    case 'V1D': D.push(v(ins.rd)); if (masked) S.push(v(ins.rd)); break;
    case 'VR': D.push(v(ins.rd)); S.push(r(ins.rs1)); if (masked) S.push(v(ins.rd)); break;
    case 'RVI': D.push(r(ins.rd)); S.push(v(ins.rs1)); break;
    case 'VRI': D.push(v(ins.rd)); S.push(r(ins.rs1), v(ins.rd)); break;
    case 'RV': D.push(r(ins.rd)); S.push(v(ins.rs1)); break;
    case 'M_LD': D.push(r(ins.rd)); S.push(r(ins.rs1)); break;
    case 'M_ST': S.push(r(ins.rs1), r(ins.rs2)); break;
    case 'M_VLD': D.push(v(ins.rd)); S.push(r(ins.rs1)); if (masked) S.push(v(ins.rd)); break;
    case 'M_VST': S.push(r(ins.rs1), v(ins.rs2)); break;
    case 'M_VLDS': D.push(v(ins.rd), r(ins.rs1)); S.push(r(ins.rs1)); if (masked) S.push(v(ins.rd)); break;
    case 'M_VSTS': D.push(r(ins.rs1)); S.push(r(ins.rs1), v(ins.rs2)); break;
    case 'B': S.push(r(ins.rs1), r(ins.rs2)); break;
    case 'J': if (ins.name === 'CALL') D.push(r(31)); break;
    case 'N': if (ins.name === 'RET') S.push(r(31)); break;
    default: break; // PR / PV: debug ops never stall the machine
  }
  if (ins.pred.reg !== 0) S.push(['p', ins.pred.reg]);
  ins.srcs = S;
  ins.dsts = D.filter(([t, i]) => !(t === 'r' && i === 0));
}

function validateBundle(ops, line, err, warn) {
  if (ops.length > 4) err(line, `A bundle holds at most 4 instructions (found ${ops.length})`);
  const cnt = { S: 0, V: 0, M: 0, C: 0 };
  ops.forEach((ins, k) => {
    const g = ins.def.group;
    if (g) cnt[g]++;
    if (g === 'C' && k !== ops.length - 1) err(line, `${ins.name} changes control flow and must be the last instruction in its bundle`);
  });
  if (cnt.S > 2) err(line, `At most 2 scalar instructions per bundle (found ${cnt.S})`);
  if (cnt.V > 1) err(line, `At most 1 vector instruction per bundle (found ${cnt.V})`);
  if (cnt.M > 1) err(line, `At most 1 memory instruction per bundle (found ${cnt.M})`);
  if (cnt.C > 1) err(line, `At most 1 control-flow instruction per bundle (found ${cnt.C})`);
  const key = ([t, i]) => `${t}${i}`;
  for (let i = 0; i < ops.length; i++) {
    for (let j = i + 1; j < ops.length; j++) {
      const a = ops[i], b = ops[j];
      for (const d of a.dsts) {
        if (b.dsts.some((x) => key(x) === key(d))) {
          const complementary = a.pred.reg !== 0 && a.pred.reg === b.pred.reg && a.pred.neg !== b.pred.neg;
          if (!complementary) err(line, `${a.name} and ${b.name} both write ${key(d)} in the same bundle (allowed only under opposite predicates, e.g. (p1) and (!p1))`);
        }
        if (b.srcs.some((x) => key(x) === key(d))) {
          warn(line, `${b.name} reads ${key(d)}, which ${a.name} writes in the same bundle: it sees the OLD value (VLIW read-before-write)`);
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Simulator                                                           */
/* ------------------------------------------------------------------ */
class SimError extends Error {}

const fmtF = (x) => {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  return String(parseFloat(x.toPrecision(7)));
};

export class Machine {
  constructor(program, config = makeConfig()) {
    this.program = program;
    this.cfg = config;
    this.reset();
  }

  setConfig(cfg) { this.cfg = cfg; }

  reset() {
    this.R = new BigInt64Array(32);
    this.P = new Uint8Array(8);
    this.P[0] = 1;
    this.Vbuf = new ArrayBuffer(32 * VBYTES);
    this.Vi = new Int32Array(this.Vbuf);
    this.Vf = new Float32Array(this.Vbuf);
    this.mem = new Uint8Array(MEM_SIZE);
    this.mem.set(this.program.dataImage);
    this.dv = new DataView(this.mem.buffer);
    this.ready = { r: new Float64Array(32), v: new Float64Array(32), p: new Float64Array(8) };
    this.memFree = 0;
    this.pc = 0;
    this.cycle = 0;
    this.halted = false;
    this.error = null;
    this.output = [];
    this.timeline = [];
    this.changed = new Set();
    this.memChanged = [];
    this.st = {
      bundles: 0, ops: 0, nullified: 0, dataStalls: 0, memStalls: 0,
      branchesTaken: 0, penaltyCycles: 0, bitsMoved: 0,
      eCompute: 0, eMove: 0, byUnit: {}, finalCycle: 0,
    };
  }

  readyOf([t, i]) { return this.ready[t][i]; }

  memLatency(bits) {
    return this.cfg.memLatency + Math.ceil(bits / this.cfg.linkBitsPerCycle) - 1;
  }

  checkAddr(addr, size, ins) {
    if (!Number.isFinite(addr) || addr < 0 || addr + size > MEM_SIZE) {
      throw new SimError(`${ins.name}: address 0x${addr.toString(16)} is outside memory (0..0x${(MEM_SIZE - 1).toString(16)})`);
    }
    const align = Math.min(size, 8) >= 4 ? 4 : size;
    if (addr % align) throw new SimError(`${ins.name}: address 0x${addr.toString(16)} is not ${align}-byte aligned`);
  }

  step() {
    if (this.halted) return false;
    const pc = this.pc;
    const bundle = this.program.bundles[pc];
    if (!bundle) {
      this.fail(`PC moved to bundle ${pc}, which is outside the program (missing HALT?)`);
      return false;
    }
    const cfg = this.cfg;
    let dep = 0;
    let usesMem = false;
    for (const ins of bundle) {
      for (const s of ins.srcs) dep = Math.max(dep, this.readyOf(s));
      for (const d of ins.dsts) dep = Math.max(dep, this.readyOf(d));
      if (ins.def.group === 'M') usesMem = true;
    }
    const base = Math.max(this.cycle, dep);
    let issue = base;
    if (usesMem && this.memFree > issue) issue = this.memFree;
    const dataStall = base - this.cycle;
    const memStall = issue - base;

    const W = [];
    const ctl = { branch: null, halt: false };
    this.changed = new Set();
    this.memChanged = [];
    try {
      for (const ins of bundle) {
        const on = (this.P[ins.pred.reg] ^ (ins.pred.neg ? 1 : 0)) === 1;
        if (!on) { this.st.nullified++; continue; }
        this.st.ops++;
        this.st.byUnit[ins.def.unit] = (this.st.byUnit[ins.def.unit] || 0) + 1;
        this.st.eCompute += cfg.units[ins.def.unit].pj;
        this.exec(ins, W, ctl, pc, issue);
      }
    } catch (e) {
      if (e instanceof SimError) {
        const ins = bundle[0];
        this.fail(`Line ${ins ? ins.line : '?'}: ${e.message}`);
        return false;
      }
      throw e;
    }
    for (const w of W) {
      if (w.k === 'r') { this.R[w.i] = w.v; this.ready.r[w.i] = issue + w.lat; this.changed.add(`r${w.i}`); }
      else if (w.k === 'v') { this.Vi.set(w.v, w.i * LANES); this.ready.v[w.i] = issue + w.lat; this.changed.add(`v${w.i}`); }
      else if (w.k === 'p') { this.P[w.i] = w.v; this.ready.p[w.i] = issue + w.lat; this.changed.add(`p${w.i}`); }
      else if (w.k === 'm') { w.fn(); this.memChanged.push(w.addr); }
    }
    this.R[0] = 0n;
    this.P[0] = 1;

    this.st.bundles++;
    this.st.dataStalls += dataStall;
    this.st.memStalls += memStall;
    this.timeline.push({
      bundle: pc, issue, dataStall, memStall,
      ops: bundle.map((i) => i.src).join('  ||  '),
      line: bundle[0] ? bundle[0].line : 0,
    });
    if (this.timeline.length > 400) this.timeline.shift();

    this.cycle = issue + 1;
    if (ctl.halt) {
      this.halted = true;
      let drain = this.cycle;
      for (const t of ['r', 'v', 'p']) for (const x of this.ready[t]) drain = Math.max(drain, x);
      this.st.finalCycle = Math.max(drain, this.memFree);
      return false;
    }
    if (ctl.branch !== null) {
      if (ctl.branch < 0 || ctl.branch >= this.program.bundles.length) {
        this.fail(`Jump to bundle ${ctl.branch}, which is outside the program`);
        return false;
      }
      this.pc = ctl.branch;
      this.cycle += cfg.branchPenalty;
      this.st.branchesTaken++;
      this.st.penaltyCycles += cfg.branchPenalty;
    } else {
      this.pc = pc + 1;
    }
    return true;
  }

  exec(ins, W, ctl, pc, issue) {
    const cfg = this.cfg;
    const R = this.R, Vi = this.Vi, Vf = this.Vf, dv = this.dv;
    const a = R[ins.rs1], b = R[ins.rs2], imm = BigInt(ins.imm);
    const lat = cfg.units[ins.def.unit].lat;
    const rd = ins.rd;
    const wr = (i, val, l = lat) => { if (i !== 0) W.push({ k: 'r', i, v: BigInt.asIntN(64, val), lat: l }); };
    const wp = (cond) => W.push({ k: 'p', i: rd, v: cond ? 1 : 0, lat });
    const mask = ins.mask;
    const A = ins.rs1 * LANES, B = ins.rs2 * LANES;
    const vw = (vd, fn, l = lat) => {
      const t = new Int32Array(LANES);
      t.set(Vi.subarray(vd * LANES, vd * LANES + LANES));
      const tf = new Float32Array(t.buffer);
      for (let i = 0; i < LANES; i++) if ((mask >> i) & 1) fn(i, t, tf);
      W.push({ k: 'v', i: vd, v: t, lat: l });
    };
    const addrOf = () => Number(BigInt.asIntN(64, a + imm));
    const moved = (bits) => { this.st.bitsMoved += bits; this.st.eMove += bits * cfg.linkPjPerBit; };
    const occupy = (bits) => { this.memFree = issue + Math.ceil(bits / cfg.linkBitsPerCycle); };
    const sh = (x) => x & 63n;

    switch (ins.name) {
      case 'ADD': wr(rd, a + b); break;
      case 'SUB': wr(rd, a - b); break;
      case 'AND': wr(rd, a & b); break;
      case 'OR': wr(rd, a | b); break;
      case 'XOR': wr(rd, a ^ b); break;
      case 'SHL': wr(rd, a << sh(b)); break;
      case 'SHR': wr(rd, BigInt.asUintN(64, a) >> sh(b)); break;
      case 'SRA': wr(rd, a >> sh(b)); break;
      case 'SLT': wr(rd, a < b ? 1n : 0n); break;
      case 'MUL': wr(rd, a * b); break;
      case 'DIV': wr(rd, b === 0n ? -1n : a / b); break;
      case 'REM': wr(rd, b === 0n ? a : a % b); break;
      case 'ADDI': wr(rd, a + imm); break;
      case 'ANDI': wr(rd, a & imm); break;
      case 'ORI': wr(rd, a | imm); break;
      case 'XORI': wr(rd, a ^ imm); break;
      case 'SHLI': wr(rd, a << sh(imm)); break;
      case 'SHRI': wr(rd, BigInt.asUintN(64, a) >> sh(imm)); break;
      case 'SRAI': wr(rd, a >> sh(imm)); break;
      case 'SLTI': wr(rd, a < imm ? 1n : 0n); break;
      case 'LI': wr(rd, imm); break;
      case 'MOV': wr(rd, a); break;
      case 'PEQ': wp(a === b); break;
      case 'PNE': wp(a !== b); break;
      case 'PLT': wp(a < b); break;
      case 'PGE': wp(a >= b); break;

      case 'VADD': vw(rd, (i, t) => { t[i] = (Vi[A + i] + Vi[B + i]) | 0; }); break;
      case 'VSUB': vw(rd, (i, t) => { t[i] = (Vi[A + i] - Vi[B + i]) | 0; }); break;
      case 'VAND': vw(rd, (i, t) => { t[i] = Vi[A + i] & Vi[B + i]; }); break;
      case 'VOR': vw(rd, (i, t) => { t[i] = Vi[A + i] | Vi[B + i]; }); break;
      case 'VXOR': vw(rd, (i, t) => { t[i] = Vi[A + i] ^ Vi[B + i]; }); break;
      case 'VMUL': vw(rd, (i, t) => { t[i] = Math.imul(Vi[A + i], Vi[B + i]); }); break;
      case 'VMAC': vw(rd, (i, t) => { t[i] = (t[i] + Math.imul(Vi[A + i], Vi[B + i])) | 0; }); break;
      case 'VFADD': vw(rd, (i, t, f) => { f[i] = Vf[A + i] + Vf[B + i]; }); break;
      case 'VFSUB': vw(rd, (i, t, f) => { f[i] = Vf[A + i] - Vf[B + i]; }); break;
      case 'VFMUL': vw(rd, (i, t, f) => { f[i] = Vf[A + i] * Vf[B + i]; }); break;
      case 'VFMA': vw(rd, (i, t, f) => { f[i] = f[i] + Vf[A + i] * Vf[B + i]; }); break;
      case 'VMOV': vw(rd, (i, t) => { t[i] = Vi[A + i]; }); break;
      case 'VCVTF': vw(rd, (i, t, f) => { f[i] = Vi[A + i]; }); break;
      case 'VCVTI': vw(rd, (i, t) => {
        const x = Math.trunc(Vf[A + i]);
        t[i] = Number.isNaN(x) ? 0 : Math.max(-2147483648, Math.min(2147483647, x));
      }); break;
      case 'VLANEID': vw(rd, (i, t) => { t[i] = i; }); break;
      case 'VBCAST': { const x = Number(BigInt.asIntN(32, a)); vw(rd, (i, t) => { t[i] = x; }); break; }
      case 'VEXT': wr(rd, BigInt(Vi[A + (ins.imm & 15)])); break;
      case 'VINS': {
        const t = new Int32Array(LANES);
        t.set(Vi.subarray(rd * LANES, rd * LANES + LANES));
        t[ins.imm & 15] = Number(BigInt.asIntN(32, a));
        W.push({ k: 'v', i: rd, v: t, lat });
        break;
      }
      case 'VREDSUM': {
        let s = 0n;
        for (let i = 0; i < LANES; i++) if ((mask >> i) & 1) s += BigInt(Vi[A + i]);
        wr(rd, s);
        break;
      }
      case 'VFREDSUM': {
        let s = 0;
        for (let i = 0; i < LANES; i++) if ((mask >> i) & 1) s += Vf[A + i];
        const t = new Int32Array(LANES);
        t.set(Vi.subarray(rd * LANES, rd * LANES + LANES));
        new Float32Array(t.buffer)[0] = s;
        W.push({ k: 'v', i: rd, v: t, lat });
        break;
      }

      case 'LD': { const ad = addrOf(); this.checkAddr(ad, 8, ins); wr(rd, dv.getBigInt64(ad, true), this.memLatency(64)); moved(64); occupy(64); break; }
      case 'LW': { const ad = addrOf(); this.checkAddr(ad, 4, ins); wr(rd, BigInt(dv.getInt32(ad, true)), this.memLatency(32)); moved(32); occupy(32); break; }
      case 'ST': { const ad = addrOf(); this.checkAddr(ad, 8, ins); W.push({ k: 'm', addr: ad, fn: () => dv.setBigInt64(ad, b, true) }); moved(64); occupy(64); break; }
      case 'SW': { const ad = addrOf(); this.checkAddr(ad, 4, ins); const val = Number(BigInt.asIntN(32, b)); W.push({ k: 'm', addr: ad, fn: () => dv.setInt32(ad, val, true) }); moved(32); occupy(32); break; }
      case 'VLD': case 'VLD.S': {
        const ad = ins.name === 'VLD' ? addrOf() : Number(a);
        this.checkAddr(ad, VBYTES, ins);
        vw(rd, (i, t) => { t[i] = dv.getInt32(ad + 4 * i, true); }, this.memLatency(512));
        if (ins.name === 'VLD.S') wr(ins.rs1, a + 64n, cfg.units.alu.lat);
        moved(512); occupy(512);
        break;
      }
      case 'VST': case 'VST.S': {
        const ad = ins.name === 'VST' ? addrOf() : Number(a);
        this.checkAddr(ad, VBYTES, ins);
        const vals = Array.from(Vi.subarray(B, B + LANES));
        W.push({ k: 'm', addr: ad, fn: () => { for (let i = 0; i < LANES; i++) if ((mask >> i) & 1) dv.setInt32(ad + 4 * i, vals[i], true); } });
        if (ins.name === 'VST.S') wr(ins.rs1, a + 64n, cfg.units.alu.lat);
        moved(512); occupy(512);
        break;
      }
      case 'FENCE': break;

      case 'BEQ': if (a === b) ctl.branch = pc + ins.imm; break;
      case 'BNE': if (a !== b) ctl.branch = pc + ins.imm; break;
      case 'BLT': if (a < b) ctl.branch = pc + ins.imm; break;
      case 'BGE': if (a >= b) ctl.branch = pc + ins.imm; break;
      case 'JMP': ctl.branch = pc + ins.imm; break;
      case 'CALL': wr(31, BigInt(pc + 1)); ctl.branch = pc + ins.imm; break;
      case 'RET': ctl.branch = Number(R[31]); break;
      case 'HALT': ctl.halt = true; break;
      case 'NOP': case 'SYNC': break;
      case 'PRINT': this.output.push(`r${ins.rs1} = ${a} (0x${BigInt.asUintN(64, a).toString(16)})`); break;
      case 'VPRINT': this.output.push(`v${ins.rs1} = [${Array.from(Vi.subarray(A, A + LANES)).join(', ')}]`); break;
      case 'VPRINTF': this.output.push(`v${ins.rs1} = [${Array.from(Vf.subarray(A, A + LANES)).map(fmtF).join(', ')}]`); break;
      default: throw new SimError(`Instruction ${ins.name} is not implemented`);
    }
  }

  fail(msg) {
    this.error = msg;
    this.halted = true;
    this.st.finalCycle = this.cycle;
  }

  run(maxBundles = 2_000_000) {
    let n = 0;
    while (!this.halted) {
      this.step();
      if (++n >= maxBundles && !this.halted) {
        this.fail(`Stopped after ${maxBundles.toLocaleString()} bundles (infinite loop?)`);
      }
    }
    return this.stats();
  }

  stats() {
    const cfg = this.cfg;
    const cycles = this.halted ? this.st.finalCycle : this.cycle;
    const ns = cycles / cfg.clockGHz;
    const eStatic = cfg.staticPowerMw * ns; // mW * ns = pJ
    const total = this.st.eCompute + this.st.eMove + eStatic;
    return {
      cycles,
      bundles: this.st.bundles,
      ops: this.st.ops,
      nullified: this.st.nullified,
      opsPerCycle: cycles ? this.st.ops / cycles : 0,
      dataStalls: this.st.dataStalls,
      memStalls: this.st.memStalls,
      branchesTaken: this.st.branchesTaken,
      penaltyCycles: this.st.penaltyCycles,
      bitsMoved: this.st.bitsMoved,
      byUnit: { ...this.st.byUnit },
      timeNs: ns,
      energyPj: { compute: this.st.eCompute, movement: this.st.eMove, static: eStatic, total },
      edp: total * ns,
      halted: this.halted,
      error: this.error,
    };
  }

  readI32(addr) { return this.dv.getInt32(addr, true); }
  readF32(addr) { return this.dv.getFloat32(addr, true); }
}

/* Convenience: assemble + run under one config */
export function runProgram(source, cfg = makeConfig(), opts = {}) {
  const asm = assemble(source, opts);
  if (!asm.ok) return { asm, machine: null, stats: null };
  const machine = new Machine(asm.program, cfg);
  const stats = machine.run(opts.maxBundles);
  return { asm, machine, stats };
}
