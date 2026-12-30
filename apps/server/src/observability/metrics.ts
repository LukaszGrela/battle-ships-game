/**
 * A tiny in-process metrics registry.
 *
 * The server does not pull in a metrics library: the numbers it needs are a
 * handful of counters, gauges and timers, and they have to work without a
 * database and without a scrape target. The registry is exported in the
 * Prometheus text format so an existing Prometheus/OTel collector can read it
 * from the `/metrics` endpoint.
 */

export interface IMetricLabels {
  [key: string]: string;
}

export interface IMetricSample {
  name: string;
  labels: IMetricLabels;
  value: number;
}

export interface IMetricTiming {
  name: string;
  labels: IMetricLabels;
  count: number;
  totalMs: number;
  maxMs: number;
  lastMs: number;
}

export interface IMetricsSnapshot {
  counters: IMetricSample[];
  gauges: IMetricSample[];
  timings: IMetricTiming[];
}

type TCounterEntry = IMetricSample;
type TGaugeEntry = IMetricSample;

const keyOf = (name: string, labels: IMetricLabels): string => {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return name;
  return `${name}|${entries.map(([key, value]) => `${key}=${value}`).join(",")}`;
};

const renderLabels = (labels: IMetricLabels): string => {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "";
  return `{${entries.map(([key, value]) => `${key}="${value}"`).join(",")}}`;
};

export class MetricsRegistry {
  readonly #counters = new Map<string, TCounterEntry>();
  readonly #gauges = new Map<string, TGaugeEntry>();
  readonly #timings = new Map<string, IMetricTiming>();

  increment(name: string, labels: IMetricLabels = {}, value = 1): void {
    const key = keyOf(name, labels);
    const existing = this.#counters.get(key);
    if (existing) {
      existing.value += value;
      return;
    }
    this.#counters.set(key, { name, labels: { ...labels }, value });
  }

  setGauge(name: string, value: number, labels: IMetricLabels = {}): void {
    this.#gauges.set(keyOf(name, labels), {
      name,
      labels: { ...labels },
      value,
    });
  }

  observe(name: string, durationMs: number, labels: IMetricLabels = {}): void {
    const key = keyOf(name, labels);
    const existing = this.#timings.get(key);
    if (!existing) {
      this.#timings.set(key, {
        name,
        labels: { ...labels },
        count: 1,
        totalMs: durationMs,
        maxMs: durationMs,
        lastMs: durationMs,
      });
      return;
    }
    existing.count += 1;
    existing.totalMs += durationMs;
    existing.maxMs = Math.max(existing.maxMs, durationMs);
    existing.lastMs = durationMs;
  }

  reset(): void {
    this.#counters.clear();
    this.#gauges.clear();
    this.#timings.clear();
  }

  snapshot(): IMetricsSnapshot {
    return {
      counters: Array.from(this.#counters.values()).map((entry) => ({
        ...entry,
        labels: { ...entry.labels },
      })),
      gauges: Array.from(this.#gauges.values()).map((entry) => ({
        ...entry,
        labels: { ...entry.labels },
      })),
      timings: Array.from(this.#timings.values()).map((entry) => ({
        ...entry,
        labels: { ...entry.labels },
      })),
    };
  }

  /** Prometheus text exposition format (version 0.0.4). */
  renderPrometheus(prefix = "battleship"): string {
    const lines: string[] = [];

    for (const counter of this.#counters.values()) {
      const name = counter.name.endsWith("_total")
        ? `${prefix}_${counter.name}`
        : `${prefix}_${counter.name}_total`;
      lines.push(`# TYPE ${name} counter`);
      lines.push(`${name}${renderLabels(counter.labels)} ${counter.value}`);
    }

    for (const gauge of this.#gauges.values()) {
      const name = `${prefix}_${gauge.name}`;
      lines.push(`# TYPE ${name} gauge`);
      lines.push(`${name}${renderLabels(gauge.labels)} ${gauge.value}`);
    }

    for (const timing of this.#timings.values()) {
      const name = `${prefix}_${timing.name}`;
      lines.push(`# TYPE ${name} summary`);
      lines.push(`${name}_count${renderLabels(timing.labels)} ${timing.count}`);
      lines.push(`${name}_sum${renderLabels(timing.labels)} ${timing.totalMs}`);
      lines.push(`${name}_max${renderLabels(timing.labels)} ${timing.maxMs}`);
      lines.push(`${name}_last${renderLabels(timing.labels)} ${timing.lastMs}`);
    }

    return `${lines.join("\n")}\n`;
  }
}

/** The registry of the running server. */
export const metrics = new MetricsRegistry();
