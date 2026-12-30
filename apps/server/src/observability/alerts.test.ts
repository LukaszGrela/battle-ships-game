import { describe, expect, it } from "vitest";
import { AlertManager, createAlertSink } from "./alerts";
import type { IAlert } from "./alerts";

describe("observability/alerts", () => {
  const createManager = (options: { now?: () => number } = {}) => {
    const sent: IAlert[] = [];
    const manager = new AlertManager({
      sink: {
        send: (alert) => {
          sent.push(alert);
        },
      },
      saveFailureThreshold: 2,
      staleSaveMs: 1_000,
      cooldownMs: 0,
      now: options.now,
    });

    return { manager, sent };
  };

  it("stays quiet below the threshold of failed saves", () => {
    const { manager, sent } = createManager();

    manager.recordSaveFailure(new Error("disk full"));

    expect(sent).toHaveLength(0);
    expect(manager.consecutiveSaveFailures).toBe(1);
  });

  it("raises an alert when the saves keep failing", () => {
    const { manager, sent } = createManager();

    manager.recordSaveFailure(new Error("disk full"));
    manager.recordSaveFailure(new Error("disk full"));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      name: "state.save.failing",
      severity: "critical",
    });
    expect(manager.consecutiveSaveFailures).toBe(2);
  });

  it("announces the recovery", () => {
    const { manager, sent } = createManager();

    manager.recordSaveFailure(new Error("disk full"));
    manager.recordSaveFailure(new Error("disk full"));
    manager.recordSaveSuccess();

    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      name: "state.save.recovered",
      severity: "info",
    });
    expect(manager.consecutiveSaveFailures).toBe(0);
  });

  it("raises a stale save alert when no save succeeded for too long", () => {
    let now = 1_000;
    const { manager, sent } = createManager({ now: () => now });

    manager.recordSaveSuccess();
    manager.checkStaleSave();
    expect(sent).toHaveLength(0);

    now += 2_000;
    manager.checkStaleSave();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      name: "state.save.stale",
      severity: "warning",
    });
  });

  it("keeps the alerts apart within the cooldown", () => {
    const sent: IAlert[] = [];
    let now = 1_000;
    const manager = new AlertManager({
      sink: {
        send: (alert) => {
          sent.push(alert);
        },
      },
      saveFailureThreshold: 1,
      staleSaveMs: 1_000,
      cooldownMs: 5_000,
      now: () => now,
    });

    manager.recordSaveFailure(new Error("disk full"));
    now += 1_000;
    manager.recordSaveFailure(new Error("disk full"));

    expect(sent).toHaveLength(1);
  });

  it("survives a broken sink", () => {
    const manager = new AlertManager({
      sink: {
        send: () => {
          throw new Error("sink is down");
        },
      },
      saveFailureThreshold: 1,
      staleSaveMs: 1_000,
    });

    manager.recordSaveFailure(new Error("disk full"));

    expect(manager.alerts).toHaveLength(1);
  });

  it("logs the alerts when no webhook is configured", () => {
    const sink = createAlertSink();

    expect(() =>
      sink.send({
        name: "state.save.failing",
        severity: "critical",
        message: "the state could not be written",
        at: new Date().toISOString(),
      }),
    ).not.toThrow();
  });
});
