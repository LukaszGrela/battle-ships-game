import { describe, expect, it } from "vitest";
import { MetricsRegistry } from "./metrics";

describe("observability/metrics", () => {
  it("counts the events of every label set separately", () => {
    const registry = new MetricsRegistry();

    registry.increment("state_save_total", { result: "success" });
    registry.increment("state_save_total", { result: "success" });
    registry.increment("state_save_total", { result: "failure" });

    expect(registry.snapshot().counters).toEqual([
      { name: "state_save_total", labels: { result: "success" }, value: 2 },
      { name: "state_save_total", labels: { result: "failure" }, value: 1 },
    ]);
  });

  it("keeps the last value of a gauge", () => {
    const registry = new MetricsRegistry();

    registry.setGauge("state_last_save_timestamp_ms", 10);
    registry.setGauge("state_last_save_timestamp_ms", 20);

    expect(registry.snapshot().gauges).toEqual([
      {
        name: "state_last_save_timestamp_ms",
        labels: {},
        value: 20,
      },
    ]);
  });

  it("measures the durations", () => {
    const registry = new MetricsRegistry();

    registry.observe("state_save_duration_ms", 10);
    registry.observe("state_save_duration_ms", 30);

    expect(registry.snapshot().timings).toEqual([
      {
        name: "state_save_duration_ms",
        labels: {},
        count: 2,
        totalMs: 40,
        maxMs: 30,
        lastMs: 30,
      },
    ]);
  });

  it("renders the Prometheus text format", () => {
    const registry = new MetricsRegistry();

    registry.increment("state_save_total", { result: "success" });
    registry.setGauge("state_last_save_timestamp_ms", 42);
    registry.observe("state_save_duration_ms", 10);

    const rendered = registry.renderPrometheus();

    expect(rendered).toContain(
      'battleship_state_save_total{result="success"} 1',
    );
    expect(rendered).toContain("battleship_state_last_save_timestamp_ms 42");
    expect(rendered).toContain("battleship_state_save_duration_ms_count 1");
    expect(rendered).toContain("battleship_state_save_duration_ms_sum 10");
    expect(rendered).toContain("battleship_state_save_duration_ms_max 10");
  });

  it("does not repeat the counter suffix", () => {
    const registry = new MetricsRegistry();

    registry.increment("mongo_operation_total", { operation: "save" });

    expect(registry.renderPrometheus()).toContain(
      'battleship_mongo_operation_total{operation="save"} 1',
    );
  });

  it("forgets everything on reset", () => {
    const registry = new MetricsRegistry();

    registry.increment("state_save_total");
    registry.setGauge("state_last_save_timestamp_ms", 1);
    registry.observe("state_save_duration_ms", 1);

    registry.reset();

    expect(registry.snapshot()).toEqual({
      counters: [],
      gauges: [],
      timings: [],
    });
  });
});
