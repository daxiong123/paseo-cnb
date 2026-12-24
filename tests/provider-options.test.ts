import assert from "node:assert/strict";
import test from "node:test";
import { readProviderCatalog } from "../client/provider-options.ts";

const model = { id: "magpie/auto/deepseek-v4.1-flash:high", label: "DeepSeek", isSelectable: true };
const entries = [
  { provider: "omp", label: "Oh My Pi", enabled: true, status: "available", models: [model, { ...model, id: "hidden", isSelectable: false }] },
  { provider: "claude", label: "Claude", enabled: false, status: "available", models: [model] },
];

test("provider catalog reads expanded and wire compact snapshots", () => {
  const expected = [{
    value: `omp/${model.id}`,
    label: "Oh My Pi · DeepSeek",
    modelLabel: "DeepSeek",
    provider: "omp",
    providerLabel: "Oh My Pi",
    thinkingOptions: [],
    modes: [],
  }];
  assert.deepEqual(readProviderCatalog({ entries }), { entries, options: expected });
  assert.deepEqual(readProviderCatalog({ entries: [], compactSnapshot: { entries } }), { entries, options: expected });
  assert.deepEqual(readProviderCatalog({ entries: [], compactSnapshot: { entries: [] } }), { entries: [], options: [] });
});

test("provider catalog falls back to provider label and keeps enabled entries without an explicit flag", () => {
  assert.deepEqual(readProviderCatalog({
    entries: [{ provider: "pi", status: "available", models: [model] }],
  }).options, [{
    value: `pi/${model.id}`,
    label: "pi · DeepSeek",
    modelLabel: "DeepSeek",
    provider: "pi",
    providerLabel: "pi",
    thinkingOptions: [],
    modes: [],
  }]);
});

test("provider catalog expands thinking options from expanded and compact snapshots", () => {
  const options = [
    { id: "low", label: "Low" },
    { id: "high", label: "High", description: "Deeper reasoning" },
  ];
  const expanded = readProviderCatalog({
    entries: [{
      provider: "omp", label: "Oh My Pi", enabled: true, status: "available",
      models: [{ ...model, thinkingOptions: options, defaultThinkingOptionId: "low" }],
    }],
  }).options[0];
  assert.deepEqual(expanded.thinkingOptions, options);
  assert.equal(expanded.defaultThinkingOptionId, "low");
  assert.deepEqual(expanded.modes, []);

  const compact = readProviderCatalog({
    entries: [],
    compactSnapshot: {
      entries: [{
        provider: "omp", label: "Oh My Pi", enabled: true, status: "available",
        models: [{ ...model, thinkingSet: 0 }],
      }],
      thinkingSets: [{ options, defaultOptionId: "high" }],
    },
  }).options[0];
  assert.deepEqual(compact.thinkingOptions, options);
  assert.equal(compact.defaultThinkingOptionId, "high");
});

test("provider catalog exposes provider permission modes", () => {
  const modes = [
    { id: "full", label: "Full access" },
    { id: "ask", label: "Always ask", description: "Prompt before writes" },
  ];
  const choice = readProviderCatalog({
    entries: [{ provider: "omp", label: "Oh My Pi", enabled: true, status: "available", modes, defaultModeId: "full", models: [model] }],
  }).options[0];
  assert.deepEqual(choice.modes, modes);
  assert.equal(choice.defaultModeId, "full");
});
