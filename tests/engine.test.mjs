import assert from "node:assert/strict";
import {
  generate,
  prepare,
  toSVG,
  metrics,
  clipSegment,
  normalize,
  routePaths,
  layerMetrics,
  simplify,
  MOTIF_NAMES,
} from "../dist/engine.mjs";

function withinBounds(p) {
  const [x0, y0, x1, y1] = p.bounds;
  let paths = 0;
  for (const l of p.layers)
    for (const path of l.paths) {
      paths++;
      assert.ok(path.length >= 2);
      for (const [x, y] of path) {
        assert.ok(Number.isFinite(x) && Number.isFinite(y));
        assert.ok(x >= x0 - 1e-7 && x <= x1 + 1e-7 && y >= y0 - 1e-7 && y <= y1 + 1e-7);
      }
    }
  return paths;
}
const solo = (name, extra = {}) => ({ motifs: { [name]: { role: "region" } }, ...extra });
const pathSet = (plot) => new Set(plot.layers.flatMap((l) => l.paths.map((p) => l.id + JSON.stringify(p))));
const segmentSet = (plot) =>
  plot.layers.map((layer) =>
    layer.paths
      .flatMap((path) =>
        path.slice(1).map((end, i) => {
          const a = path[i].map((v) => v.toFixed(3)).join(" "),
            b = end.map((v) => v.toFixed(3)).join(" ");
          return a < b ? a + " / " + b : b + " / " + a;
        }),
      )
      .sort(),
  );

// Clipping
assert.deepEqual(clipSegment([-5, 5], [15, 5], [0, 0, 10, 10]), [
  [0, 5],
  [10, 5],
]);
assert.equal(clipSegment([-5, -5], [-1, -1], [0, 0, 10, 10]), null);
assert.equal(clipSegment([-1, 2], [-1, 8], [0, 0, 10, 10]), null);
assert.deepEqual(clipSegment([3, 3], [3, 3], [0, 0, 10, 10]), [
  [3, 3],
  [3, 3],
]);
assert.deepEqual(
  simplify([
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 1],
  ]),
  [
    [0, 0],
    [2, 0],
    [3, 1],
  ],
);

// Each motif alone: determinism, seed sensitivity, bounds, clean SVG, routing.
for (const mode of MOTIF_NAMES) {
  const opts = solo(mode, { seed: "proof-01" }),
    a = generate(opts),
    b = generate(opts),
    svg = toSVG(a);
  assert.equal(a.options.mode, mode);
  assert.deepEqual(a, b, "Seed must reproduce geometry");
  assert.notEqual(
    svg,
    toSVG(generate({ ...opts, seed: "proof-02" })),
    "Different seeds must change geometry",
  );
  assert.ok(withinBounds(a) > 100, mode + " should draw a substantial plot");
  assert.ok(svg.includes('width="210mm"'));
  assert.ok(!/<(rect|text|image|polygon|circle)\b/.test(svg));
  assert.equal((svg.match(/<path /g) || []).length, metrics(a).count);
  assert.ok(toSVG(a, { selected: ["pen-1"] }).includes('id="pen-1"'));
  assert.ok(!toSVG(a, { selected: ["pen-1"] }).includes('id="pen-2"'));
  const sorted = prepare(a, true),
    ma = metrics(a),
    mb = metrics(sorted);
  assert.ok(mb.count <= ma.count);
  assert.equal(ma.points - mb.points, ma.count - mb.count, "Each join shares exactly one point");
  assert.deepEqual(segmentSet(sorted), segmentSet(a), "Routing preserves every layer's line segments");
  assert.ok(Math.abs(ma.draw - mb.draw) < 1e-7);
  assert.ok(mb.travel <= ma.travel, "Routing must reduce travel");
  console.log(
    mode.padEnd(8),
    String(ma.count).padStart(5) + " paths",
    (ma.draw / 1000).toFixed(1) + " m ink",
    "travel " + (ma.travel / 1000).toFixed(1) + " → " + (mb.travel / 1000).toFixed(1) + " m",
  );
}

// Legacy v0.1 options still work; image mode falls back to ribbons.
assert.equal(normalize({ mode: "wire" }).motifs.wire.role, "region");
assert.equal(normalize({ mode: "wire" }).motifs.ribbons.role, "off");
assert.equal(normalize({ mode: "image" }).mode, "ribbons");
assert.deepEqual(generate({ mode: "signal", seed: "x" }), generate(solo("signal", { seed: "x" })));
// Nothing active → ribbons.
assert.equal(normalize({ motifs: { ribbons: { role: "off" } } }).mode, "ribbons");

// Stability: density only adds signal bars; it does not reshuffle the composition.
{
  const lo = pathSet(generate(solo("signal", { seed: "SG-407", density: 50, crosshatch: false }))),
    hi = pathSet(generate(solo("signal", { seed: "SG-407", density: 51, crosshatch: false })));
  for (const p of lo) assert.ok(hi.has(p), "Raising density must keep existing signal bars");
  assert.ok(hi.size >= lo.size);
}

// Blends: bounds, determinism, every active motif contributes, overlays add marks.
{
  const mix = {
    seed: "MX-1",
    motifs: {
      ribbons: { role: "region", amount: 50 },
      growth: { role: "region", amount: 50 },
      signal: { role: "overlay", amount: 30, pen: "2" },
    },
  };
  const a = generate(mix);
  assert.equal(a.options.mode, "blend");
  assert.deepEqual(a, generate(mix));
  assert.ok(withinBounds(a) > 200);
  const ribbonsOnly = metrics(generate(solo("ribbons", { seed: "MX-1" }))).draw,
    blended = metrics(a).draw;
  assert.ok(blended < ribbonsOnly * 1.5 && blended > 0, "Regions share the page rather than stacking");
  const noOverlay = generate({ ...mix, motifs: { ...mix.motifs, signal: { role: "off" } } });
  assert.ok(metrics(a).count > metrics(noOverlay).count, "Overlay adds paths");
  // Masked fragments are never confetti.
  for (const l of a.layers)
    for (const p of l.paths) {
      let len = 0;
      for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      assert.ok(len > 0.05);
    }
  // Region amounts steer the share of the page.
  const share = (amount) =>
    metrics(
      generate({
        seed: "MX-1",
        motifs: { ribbons: { role: "region", amount }, wire: { role: "region", amount: 100 - amount } },
      }),
    ).count;
  assert.notEqual(share(20), share(80));
}

// Fixed pen assignment routes a motif to one layer.
{
  const p = generate(solo("signal", { seed: "pens", motifs: { signal: { role: "region", pen: "3" } } }));
  assert.equal(p.layers[0].paths.length + p.layers[1].paths.length, 0);
  assert.ok(p.layers[2].paths.length > 0);
}

// Extreme pages stay in bounds.
for (const mode of MOTIF_NAMES)
  for (const opts of [
    { width: 50, height: 900, margin: 100, distortion: 100, spacing: 4 },
    { width: 500, height: 50, margin: 1, spacing: 0.35, pen: 2 },
  ]) {
    const p = generate(solo(mode, opts));
    withinBounds(p);
    assert.ok(p.bounds[2] > p.bounds[0]);
  }

// Untrusted input is sanitised.
const normalized = normalize({
  width: Infinity,
  height: NaN,
  colors: null,
  palette: "custom",
  imageDataURL: "data:image/png;...",
  seed: '<script>&"',
  motifs: { growth: { role: "evil", pen: "<x>" } },
});
assert.ok(!("imageDataURL" in normalized));
assert.equal(normalized.width, 210);
assert.deepEqual(normalized.colors, ["#383c37", "#8c4f3c", "#798276"]);
assert.equal(normalized.motifs.growth.pen, "all");
assert.ok(toSVG(generate(normalized)).includes("&lt;script&gt;&amp;&quot;"));

// Diagrams in the grimoire's sketching marks.
{
  const { EXAMPLE, parseDiagram } = await import("../dist/diagram.mjs");
  assert.equal(parseDiagram(EXAMPLE).errors.length, 0, "The worked example parses cleanly");
  const bad = parseDiagram(
    [
      'standing a "A"',
      "wizard w",
      "standing a",
      "a -> nobody",
      'boundary b "B" : a ghost',
      "a ->",
      'meaning gate "a sign-off"',
      "ground",
      "ground",
    ].join("\n"),
  );
  assert.deepEqual(
    bad.errors.map((e) => e.line),
    [2, 3, 4, 5, 6, 9],
    "Errors are reported against their lines: " + JSON.stringify(bad.errors),
  );
  assert.equal(bad.meanings.gate, "a sign-off");

  const off = Object.fromEntries(MOTIF_NAMES.map((k) => [k, { role: "off" }]));
  const only = { seed: "DG", palette: "earth", motifs: off, diagram: { text: EXAMPLE } },
    a = generate(only);
  assert.equal(a.options.mode, "diagram");
  assert.deepEqual(a, generate(only), "Diagram geometry is deterministic");
  assert.ok(withinBounds(a) > 300);
  assert.ok(a.layers[1].paths.length > 0, "Red marks go to pen 2");
  assert.equal(a.layers[2].paths.length, 0, "Nothing else is drawn");
  assert.ok(!/<(rect|circle|polygon|text)\b/.test(toSVG(a)), "Dots and fills are drawn as strokes");
  // The key states every mark used, and only those.
  const key = a.diagram.stats.key;
  assert.equal(key.length, 9);
  assert.ok(key.includes("Gate: a required gate"));
  assert.ok(key.includes("Break: a cut"));
  assert.ok(!key.some((k) => k.startsWith("Regulation")));
  const restated = generate({ ...only, diagram: { text: EXAMPLE + '\nmeaning gate "a sign-off"' } });
  assert.ok(restated.diagram.stats.key.includes("Gate: a sign-off"));
  // A different seed changes ornament, not layout or meaning.
  assert.notDeepEqual(generate({ ...only, seed: "DG2" }).layers, a.layers);
  assert.deepEqual(generate({ ...only, seed: "DG2" }).diagram.stats, a.diagram.stats);

  // Motifs keep clear of the diagram.
  const clearance = 8,
    withRibbons = generate({
      ...only,
      motifs: { ...off, ribbons: { role: "region", pen: "3" } },
      diagram: { text: EXAMPLE, clearance },
    }),
    marks = [...a.layers[0].paths, ...a.layers[1].paths].flatMap((p) => p),
    cell = 2,
    grid = new Map();
  for (const [x, y] of marks) {
    const k = Math.floor(x / cell) + "," + Math.floor(y / cell);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y]);
  }
  const nearest = ([x, y]) => {
    let d = Infinity;
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++)
        for (const q of grid.get(Math.floor(x / cell) + i + "," + (Math.floor(y / cell) + j)) || [])
          d = Math.min(d, Math.hypot(q[0] - x, q[1] - y));
    return d;
  };
  const motif = withRibbons.layers[2].paths.flat();
  assert.ok(motif.length > 1000, "Ribbons still fill the rest of the page");
  assert.ok(
    motif.every((p) => nearest(p) > 3),
    "Motif lines stay out of the clear space",
  );

  // Comments alone are not a diagram; with no diagram something must still be drawn.
  assert.equal(normalize({ motifs: off, diagram: { text: "# just a note" } }).mode, "ribbons");
  assert.equal(generate({ diagram: { text: "" } }).diagram, null);
}

// Sorting draws straight through paths that touch end to end, in either direction, and nothing else.
{
  const plot = {
      options: { speed: 40, travelSpeed: 100, liftDelay: 0.35 },
      layers: [
        {
          id: "pen-1",
          name: "One",
          paths: [
            [[0, 0], [10, 0]],
            [[50, 0], [50, 9]],
            [[20, 0], [10, 0]],
            [[20, 0.01], [30, 0]],
          ],
        },
        { id: "pen-2", name: "Two", paths: [[[50, 9], [60, 9]]] },
      ],
    },
    before = JSON.stringify(plot),
    [one, two] = prepare(plot, true).layers;
  assert.deepEqual(one.paths, [
    [[0, 0], [10, 0], [20, 0]],
    [[20, 0.01], [30, 0]],
    [[50, 0], [50, 9]],
  ]);
  assert.equal(two.paths.length, 1, "A different pen always lifts");
  assert.equal(JSON.stringify(plot), before, "The input plot is left alone");
}

// Growth is mostly branches that start on their parent: sorting should save many lifts.
{
  const raw = generate({ seed: "lifts", motifs: { growth: { role: "region", amount: 100 } } }),
    sorted = prepare(raw, true);
  assert.ok(metrics(sorted).count < metrics(raw).count * 0.85);
  assert.deepEqual(prepare(raw, true), sorted, "Routing is deterministic");
}

// Nearest-end routing alone walks right past the stragglers and has to come back for them.
{
  const paths = [0, 1, -1.5, 4, -7, 15].map((x) => [[x, 0], [x, 0.1]]),
    travel = (r) => r.reduce((t, p, i) => t + Math.hypot(p[0][0] - (i ? r[i - 1].at(-1)[0] : 0), 0), 0);
  assert.equal(travel(routePaths(paths)), 29, "Out to -7, then across to 15");
}

const route = routePaths([
  [
    [0, 0],
    [1, 0],
  ],
  [
    [100, 100],
    [101, 101],
  ],
  [
    [2, 0],
    [3, 0],
  ],
]);
assert.equal(route.length, 3);
assert.deepEqual(route[1], [
  [2, 0],
  [3, 0],
]);
// Layer-aware routing starts at the previous layer's actual endpoint.
const nearby = [
  [[10, 0], [11, 0]],
  [[0, 0], [1, 0]],
];
assert.deepEqual(routePaths(nearby, [10, 0])[0], nearby[0]);
const layerPlot = {
  options: { speed: 10, travelSpeed: 20, liftDelay: 0.5 },
  layers: [
    { id: "pen-1", name: "One", paths: [[[0, 0], [10, 0]]] },
    { id: "pen-2", name: "Two", paths: [[[0, 0], [1, 0]], [[10, 0], [11, 0]]] },
  ],
};
const layeredRoute = prepare(layerPlot, true);
assert.deepEqual(layeredRoute.layers[1].paths[0], [[10, 0], [11, 0]]);
for (let i = 0; i < layerPlot.layers.length; i++) {
  const before = layerPlot.layers[i].paths;
  const after = layeredRoute.layers[i].paths;
  assert.equal(after.length, before.length, "Routing cannot drop paths, or join ones that do not touch");
  assert.ok(
    after.every((p) => {
      const forward = JSON.stringify(p);
      const reverse = JSON.stringify([...p].reverse());
      return before.some((q) => JSON.stringify(q) === forward || JSON.stringify(q) === reverse);
    }),
    "Routing may reverse paths but cannot change their geometry",
  );
}

// Travel includes pen changes instead of resetting to the origin per layer.
const continuousPlot = {
  options: { speed: 10, travelSpeed: 20, liftDelay: 0.5 },
  layers: [
    { id: "a", name: "A", paths: [[[0, 0], [10, 0]]] },
    { id: "b", name: "B", paths: [[[20, 0], [20, 10]]] },
  ],
};
const continuous = metrics(continuousPlot);
assert.equal(continuous.draw, 20);
assert.equal(continuous.travel, 10);
assert.equal(continuous.seconds, 2 + 0.5 + 1);
assert.deepEqual(layerMetrics(continuousPlot).map((l) => l.travel), [0, 10]);
assert.deepEqual(continuous.layers.map((l) => l.id), ["a", "b"]);
assert.deepEqual(continuous.layers[1].start, [10, 0]);

console.log(
  "All geometry, clipping, determinism, blending, stability, diagram, layer-aware routing, metrics, and SVG export checks passed.",
);
