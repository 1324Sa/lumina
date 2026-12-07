// Run with: node tests/core.test.js
import assert from 'node:assert/strict';
import {
  assemble, Machine, makeConfig, runProgram, encode, decode, PRESETS, INSTRUCTIONS,
} from '../assets/js/lumina-core.js';
import { EXAMPLES } from '../assets/js/examples.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { console.error(`FAIL ${name}\n     ${e.message}`); process.exitCode = 1; }
};

// Every example assembles, runs to HALT and prints the expected value under every preset
for (const ex of EXAMPLES) {
  for (const key of Object.keys(PRESETS)) {
    test(`${ex.id} [${key}]`, () => {
      const { asm, machine, stats } = runProgram(ex.source, makeConfig(key));
      assert.ok(asm.ok, JSON.stringify(asm.errors));
      assert.equal(stats.error, null, stats.error);
      assert.ok(stats.halted);
      const out = machine.output.join('\n');
      assert.ok(out.includes(ex.expect.print), `output was:\n${out}`);
    });
  }
}

test('predication example: branch version also gives 17', () => {
  const { machine } = runProgram(EXAMPLES.find((e) => e.id === 'predication').source);
  assert.ok(machine.output.includes('r4 = 17 (0x11)'), machine.output.join('\n'));
  assert.ok(machine.output.some((l) => l.startsWith('v2 = [0, 2, 4, 6, 8, 10, 12, 14, 0, 0')), machine.output.join('\n'));
});

test('ilp example r2 = 3775', () => {
  const { machine } = runProgram(EXAMPLES.find((e) => e.id === 'ilp').source);
  assert.ok(machine.output.includes('r2 = 3775 (0xebf)'));
});

test('matvec stores y in memory', () => {
  const { asm, machine } = runProgram(EXAMPLES.find((e) => e.id === 'matvec').source);
  const y = asm.program.symbols.y.value;
  assert.equal(machine.readI32(y), 120);
  assert.equal(machine.readI32(y + 60), 360);
});

test('serialized ILP gives the same answer with more cycles', () => {
  const src = EXAMPLES.find((e) => e.id === 'ilp').source;
  const a = runProgram(src, makeConfig('stacked'));
  const b = runProgram(src, makeConfig('stacked'), { serialize: true });
  assert.deepEqual(a.machine.output, b.machine.output);
  assert.ok(b.stats.cycles > a.stats.cycles, `${b.stats.cycles} vs ${a.stats.cycles}`);
});

test('encode/decode round-trip for every instruction', () => {
  for (const def of INSTRUCTIONS) {
    const ins = {
      def, parallel: true, pred: { reg: 5, neg: true }, rd: 7, rs1: 19, rs2: 31, mask: 0xa5c3, imm: -12345,
    };
    const d = decode(encode(ins));
    assert.equal(d.def.name, def.name);
    assert.equal(d.parallel, true);
    assert.deepEqual(d.pred, { reg: 5, neg: true });
    assert.equal(d.rd, 7); assert.equal(d.rs1, 19); assert.equal(d.rs2, 31);
    assert.equal(d.mask, 0xa5c3); assert.equal(d.imm, -12345);
  }
});

test('assembler errors: unknown op, bad register, too many vector ops, control not last', () => {
  const r = assemble(`.text
  FOO r1, r2
  ADD r1, r2, r40
  VADD v1, v2, v3 || VSUB v4, v5, v6
  JMP x || ADD r1, r1, r1
x: HALT`);
  assert.equal(r.ok, false);
  const msgs = r.errors.map((e) => `${e.line}:${e.msg}`).join('\n');
  assert.match(msgs, /2:Unknown instruction "FOO"/);
  assert.match(msgs, /3:Expected a scalar register/);
  assert.match(msgs, /4:At most 1 vector instruction/);
  assert.match(msgs, /5:JMP changes control flow and must be the last/);
});

test('same-bundle double write is an error unless predicates are opposite', () => {
  assert.equal(assemble('MOV r1, r2 || MOV r1, r3\nHALT').ok, false);
  assert.equal(assemble('(p1) MOV r1, r2 || (!p1) MOV r1, r3\nHALT').ok, true);
});

test('VLIW read-before-write semantics (swap in one bundle)', () => {
  const { machine, asm } = runProgram(`LI r1, 5 || LI r2, 9
MOV r1, r2 || MOV r2, r1
PRINT r1
PRINT r2
HALT`);
  assert.ok(asm.warnings.length >= 0);
  assert.deepEqual(machine.output, ['r1 = 9 (0x9)', 'r2 = 5 (0x5)']);
});

test('scoreboard: dependent load stalls for memory latency', () => {
  const src = `.data 0x100
v: .i32 7
.text
LI r1, v
LW r2, 0(r1)
ADDI r3, r2, 1
PRINT r3
HALT`;
  const slow = runProgram(src, makeConfig('planar'));
  const fast = runProgram(src, makeConfig('stacked'));
  assert.ok(slow.machine.output[0].startsWith('r3 = 8'));
  assert.ok(slow.stats.dataStalls > fast.stats.dataStalls);
});

test('out-of-range memory access is reported, not crashed', () => {
  const { stats } = runProgram('LI r1, 0x7FFFF\nLD r2, 0(r1)\nHALT');
  assert.match(stats.error, /outside memory/);
});

test('infinite loop is stopped', () => {
  const { stats } = runProgram('top: JMP top', makeConfig(), { maxBundles: 1000 });
  assert.match(stats.error, /infinite loop/);
});

test('64-bit arithmetic wraps and division by zero is defined', () => {
  const { machine } = runProgram(`LI r1, 1
SHLI r1, r1, 63
ADDI r2, r1, -1
DIV r3, r1, r0
PRINT r1
PRINT r2
PRINT r3
HALT`);
  assert.equal(machine.output[0], 'r1 = -9223372036854775808 (0x8000000000000000)');
  assert.equal(machine.output[1], 'r2 = 9223372036854775807 (0x7fffffffffffffff)');
  assert.equal(machine.output[2], 'r3 = -1 (0xffffffffffffffff)');
});

test('photonic preset pays laser static energy', () => {
  const src = EXAMPLES.find((e) => e.id === 'stream-copy').source;
  const p = runProgram(src, makeConfig('photonic'));
  assert.ok(p.stats.energyPj.static > 0);
  const s = runProgram(src, makeConfig('stacked'));
  assert.equal(s.stats.energyPj.static, 0);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
