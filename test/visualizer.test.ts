import assert from "node:assert/strict";
import { test } from "node:test";
import { RecordingMeter, SpectrumAnalyzer } from "../src/visualizer.js";

test("analyzer levels rise on a tone and decay on silence", () => {
  const analyzer = new SpectrumAnalyzer();
  const tone = new Float32Array(512);
  for (let index = 0; index < tone.length; index += 1) {
    // 1 kHz at the 16 kHz capture rate.
    tone[index] = Math.sin((2 * Math.PI * index) / 16) * 0.5;
  }
  analyzer.push(tone);
  const peak = Math.max(...analyzer.bands);
  assert.ok(peak > 0);
  analyzer.push(new Float32Array(512));
  assert.ok(Math.max(...analyzer.bands) < peak);
  analyzer.reset();
  assert.ok(analyzer.bands.every((band) => band === 0));
});

test("recording meter renders a dimmed live preview under the meter line", () => {
  const widgets: Array<string[] | undefined> = [];
  const ctx = {
    hasUI: true,
    ui: {
      theme: { fg: (_color: string, text: string) => text },
      setWidget: (_key: string, lines?: string[]) => { widgets.push(lines); },
    },
  } as never;
  const meter = new RecordingMeter();
  meter.start(ctx, "hint");
  meter.setPreview("  hello   world  ");
  const withPreview = widgets.at(-1);
  assert.ok(withPreview);
  assert.equal(withPreview.length, 2);
  assert.equal(withPreview[1], "hello world");
  meter.setPreview("hello world");
  assert.equal(widgets.at(-1)?.length, 2);
  meter.stop();
  assert.equal(widgets.at(-1), undefined);
});
