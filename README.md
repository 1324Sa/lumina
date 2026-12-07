# Lumina — open research platform for electro-photonic VLIW processors

Lumina is a processor-architecture research platform by **Saleh Khaled Saleh Alzhrani**.
It started as the *Lumina 1* concept: a GaN-photonic hardware-software co-design proposal.
It is now a set of tools for testing those ideas:

- **ISA v0.1**: a 64-bit, statically scheduled VLIW + SIMD instruction set
  (68 instructions, 4-wide bundles, 16-lane vectors, predication, lane masks).
- **Assembler**: a two-pass assembler that produces bit-exact 64-bit machine words and clear error messages.
- **Cycle-level simulator**: in-order issue with a scoreboard, a memory-port model, stall accounting,
  and an energy model. It has three memory-system presets: planar electrical, 3D-stacked (TSV),
  and an electro-photonic link.
- **Research agenda**: five testable hypotheses, a staged roadmap and a reading list.

Everything runs in the browser as a static site, with no build step and no dependencies.

## Pages

| Page | What it is |
|---|---|
| `index.html` | Overview |
| `isa.html` | ISA specification (generated from the same table the assembler uses) |
| `playground.html` | Editor, assembler, simulator, experiments |
| `research.html` | Hypotheses, roadmap, reading list |
| `design-notes.html` | How the original concept maps to physics and evidence |

## Run locally

ES modules need a web server, because opening the files directly with `file://` won't work:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Tests

```bash
node tests/core.test.js     # Node 18+
```

The tests run every example under every memory preset, check the encode/decode round-trip for all
instructions, and cover assembler errors, VLIW read-before-write semantics, scoreboard stalls,
memory faults and 64-bit arithmetic.

## Deploy on GitHub Pages

1. Create a repository (for example `lumina`) and push these files to the `main` branch.
2. In the repository, go to **Settings → Pages → Build and deployment**, choose
   **Deploy from a branch**, then pick `main` and `/ (root)`.
3. The site appears at `https://<your-username>.github.io/lumina/`.

The `.nojekyll` file tells GitHub Pages to serve the files exactly as they are.

## Project layout

```
assets/js/lumina-core.js   ISA table, encoder/decoder, assembler, simulator (single source of truth)
assets/js/examples.js      example programs with expected output
assets/js/playground.js    playground UI
assets/js/site.js          shared header/footer
assets/css/style.css       styles
tests/core.test.js         test suite
```

## Status and honesty note

There is no Lumina chip. Timing and energy results come from a model with editable, illustrative
parameters. Phase 2 of the roadmap replaces them with cited values from the literature.
See `design-notes.html` for which parts of the original concept are proven, which are open research,
and which conflict with physics.

## License

MIT. See `LICENSE`.
