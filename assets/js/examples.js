/* Example programs for the Lumina playground (also used by the test suite). */

export const EXAMPLES = [
  {
    id: 'vector-add',
    title: '1. Vector add (16 lanes)',
    summary: 'Load two 16-element int vectors, add them in one instruction, store the result.',
    expect: { print: 'v3 = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010, 1111, 1212, 1313, 1414, 1515, 1616]' },
    source: `; Example 1 - add two 16-lane int32 vectors and store the result
; Each line is one VLIW bundle; "||" puts instructions in the same bundle.

.data 0x1000
A:  .iseq 1, 1, 16            ; 1, 2, ..., 16
B:  .iseq 100, 100, 16        ; 100, 200, ..., 1600
C:  .space 64

.text
        LI   r1, A     || LI r2, B      ; two scalar slots in one bundle
        LI   r3, C
        VLD  v1, 0(r1)
        VLD  v2, 0(r2)
        VADD v3, v1, v2                ; 16 additions, one instruction
        VST  v3, 0(r3)
        VPRINT v3
        HALT
`,
  },
  {
    id: 'dot-product',
    title: '2. Dot product (f32, streaming + FMA)',
    summary: 'A 64-element float dot product using streaming loads, fused multiply-add and a reduction.',
    expect: { print: 'v5 = [1040,' },
    source: `; Example 2 - dot product of two 64-element f32 vectors
; X = 1, 2, ..., 64   Y = 0.5 everywhere   ->   X . Y = 1040

.data 0x2000
X:  .fseq 1.0, 1.0, 64
Y:  .ffill 64, 0.5

.text
        LI   r1, X     || LI r2, Y
        LI   r3, 4                     ; 64 elements / 16 lanes
        VBCAST v0, r0                  ; accumulator = 0.0
loop:   VLD.S v1, (r1)+ || ADDI r3, r3, -1
        VLD.S v2, (r2)+
        VFMA  v0, v1, v2 || BNE r3, r0, loop
        VFREDSUM v5, v0                ; v5[0] = sum of all lanes
        VPRINTF v5
        HALT
`,
  },
  {
    id: 'predication',
    title: '3. Predication vs branches',
    summary: 'max(a, b) computed two ways: with predicates (no branch) and with a branch. Compare the cycles.',
    expect: { print: 'r3 = 17' },
    source: `; Example 3 - predication (the realistic form of "run both paths")
; The concept deck proposed running IF and ELSE in two colours of light.
; Real hardware does this with predicates: both instructions issue,
; only the one whose predicate is true writes its result.

.text
        LI  r1, -42    || LI r2, 17
        PLT p1, r1, r2                         ; p1 = (r1 < r2)
  (p1)  MOV r3, r2     || (!p1) MOV r3, r1     ; same bundle, opposite predicates
        PRINT r3

; The same thing with a branch - pays the branch penalty
        BLT r1, r2, take_b
        MOV r4, r1
        JMP done
take_b: MOV r4, r2
done:   PRINT r4

; Lane masks: only lanes 0-7 are written
        VLANEID v1
        VADD v2, v1, v1 @0x00FF
        VPRINT v2
        HALT
`,
  },
  {
    id: 'ilp',
    title: '4. Instruction-level parallelism',
    summary: 'Two independent sums packed into bundles. Use "VLIW vs serialized" to measure the gain.',
    expect: { print: 'r1 = 1275' },
    source: `; Example 4 - two independent accumulations interleaved in bundles
; r1 = 1 + 2 + ... + 50 = 1275
; r2 = 100 + 99 + ... + 51 = 3775
; Run "VLIW vs serialized" to see how much the compiler's packing helps.

.text
        LI r1, 0    || LI r2, 0
        LI r3, 1    || LI r4, 100
        LI r5, 50
loop:   ADD  r1, r1, r3  || ADD  r2, r2, r4
        ADDI r3, r3, 1   || ADDI r4, r4, -1
        ADDI r5, r5, -1
        BNE  r5, r0, loop
        PRINT r1
        PRINT r2
        HALT
`,
  },
  {
    id: 'matvec',
    title: '5. Matrix x vector (16 x 16 int)',
    summary: 'y = M x with column-wise multiply-accumulate. Memory latency matters: compare the presets.',
    expect: { print: 'v0 = [120, 136, 152, 168, 184, 200, 216, 232, 248, 264, 280, 296, 312, 328, 344, 360]' },
    source: `; Example 5 - y = M . x for a 16x16 int matrix stored column by column
; M[i][j] = i + j,  x = all ones   ->   y[i] = 16*i + 120

.data 0x3000
M:  .iseq 0, 1, 16
    .iseq 1, 1, 16
    .iseq 2, 1, 16
    .iseq 3, 1, 16
    .iseq 4, 1, 16
    .iseq 5, 1, 16
    .iseq 6, 1, 16
    .iseq 7, 1, 16
    .iseq 8, 1, 16
    .iseq 9, 1, 16
    .iseq 10, 1, 16
    .iseq 11, 1, 16
    .iseq 12, 1, 16
    .iseq 13, 1, 16
    .iseq 14, 1, 16
    .iseq 15, 1, 16
x:  .fill 16, 1
y:  .space 64

.text
        LI r1, M     || LI r2, x
        LI r4, 16                      ; 16 columns
        VBCAST v0, r0                  ; y = 0
col:    VLD.S v1, (r1)+ || ADDI r4, r4, -1   ; next column of M
        LW    r5, 0(r2) || ADDI r2, r2, 4    ; x[j]
        VBCAST v2, r5
        VMAC  v0, v1, v2 || BNE r4, r0, col  ; y += M[:,j] * x[j]
        LI  r6, y
        VST v0, 0(r6)
        VPRINT v0
        HALT
`,
  },
  {
    id: 'stream-copy',
    title: '6. Streaming copy (bandwidth test)',
    summary: 'Copy 1 KiB with streaming vector loads/stores. Shows how link bandwidth and latency change runtime and energy.',
    expect: { print: 'r5 = 255' },
    source: `; Example 6 - copy 1 KiB (256 int32 values) with streaming vector ops
; This kernel is all data movement, so the memory-system preset dominates.

.data 0x4000
src: .iseq 0, 1, 256
dst: .space 1024

.text
        LI r1, src  || LI r2, dst
        LI r3, 16                       ; 16 x 64 bytes
copy:   VLD.S v1, (r1)+ || ADDI r3, r3, -1
        VST.S v1, (r2)+ || BNE r3, r0, copy
        LI r4, dst
        LW r5, 1020(r4)                 ; last element should be 255
        PRINT r5
        HALT
`,
  },
  {
    id: 'subroutine',
    title: '7. Subroutine call (factorial)',
    summary: 'CALL / RET with a loop: computes 10! = 3628800.',
    expect: { print: 'r10 = 3628800' },
    source: `; Example 7 - CALL / RET: factorial of 10

.text
        LI r1, 10
        CALL fact
        PRINT r10
        HALT

; fact: r10 = r1!   (uses r2)
fact:   LI r10, 1  || MOV r2, r1
floop:  MUL r10, r10, r2
        ADDI r2, r2, -1
        BNE r2, r0, floop
        RET
`,
  },
];
