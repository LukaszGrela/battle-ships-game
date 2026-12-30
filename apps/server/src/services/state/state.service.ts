import type { Server } from "socket.io";
import { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import { RESTART_RECONNECT_GRACE_MS, getStateDir } from "../../config/state";
import { beginRestartGrace } from "../../utils/reconnectGrace";
import { FileStateStore } from "./FileStateStore";
import type { IStateStore } from "./IStateStore";
import { collectStateSnapshot } from "./snapshot";
import { restoreStateSnapshot } from "./restore";
import type { IRestoreReport, IStateSaveResult } from "./types";
import { metrics } from "../../observability/metrics";
import { AlertManager, createAlertSink } from "../../observability/alerts";
import { getObservabilityConfig } from "../../config/observability";

type TGameServer = Server<IClientToServerEvents, IServerToClientEvents>;

export interface IStateServiceOptions {
  dir?: string;
  fileName?: string;
  store?: IStateStore;
  /** Alerts about the state; the server creates one by default. */
  alerts?: AlertManager;
}

/**
 * Snapshot coordinator: collects the live state, persists it atomically and
 * restores it on the next boot.
 *
 * `save()` is serialized internally — two overlapping saves would race on the
 * temporary file — and never rejects the previous chain, so a failed save does
 * not block the next one (the interval must keep running).
 */
export class StateService {
  readonly #store: IStateStore;
  readonly #alerts: AlertManager;
  #chain: Promise<unknown> = Promise.resolve();
  #lastSavedAt?: string;

  constructor(options: IStateServiceOptions = {}) {
    this.#store =
      options.store ??
      new FileStateStore({
        dir: options.dir ?? getStateDir(),
        fileName: options.fileName,
      });
    const observability = getObservabilityConfig();
    this.#alerts =
      options.alerts ??
      new AlertManager({
        sink: createAlertSink(observability.alertWebhookUrl),
        saveFailureThreshold: observability.alertSaveFailureThreshold,
        staleSaveMs: observability.alertStaleSaveMs,
        cooldownMs: observability.alertCooldownMs,
      });
  }

  /** The alerts of this state service. */
  get alerts(): AlertManager {
    return this.#alerts;
  }

  get filePath(): string | undefined {
    return this.#store.filePath;
  }

  get lastSavedAt(): string | undefined {
    return this.#lastSavedAt;
  }

  save(): Promise<IStateSaveResult> {
    const run = this.#chain.then(async () => {
      const startedAt = Date.now();
      try {
        const result = await this.#store.save(collectStateSnapshot());
        this.#lastSavedAt = result.savedAt;
        metrics.increment("state_save_total", { result: "success" });
        metrics.observe("state_save_duration_ms", Date.now() - startedAt);
        metrics.setGauge("state_last_save_timestamp_ms", Date.now());
        this.#alerts.recordSaveSuccess();
        return result;
      } catch (error) {
        metrics.increment("state_save_total", { result: "failure" });
        metrics.observe("state_save_duration_ms", Date.now() - startedAt);
        this.#alerts.recordSaveFailure(error);
        throw error;
      }
    });

    this.#chain = run.catch(() => undefined);

    return run;
  }

  async restore(io: TGameServer): Promise<IRestoreReport> {
    const startedAt = Date.now();
    try {
      const report = await this.#restore(io);
      metrics.increment("state_restore_total", { result: "ok" });
      metrics.observe("state_restore_duration_ms", Date.now() - startedAt);
      metrics.setGauge("state_restored_rooms", report.rooms.length);
      return report;
    } catch (error) {
      metrics.increment("state_restore_total", { result: "failure" });
      metrics.observe("state_restore_duration_ms", Date.now() - startedAt);
      throw error;
    }
  }

  async #restore(io: TGameServer): Promise<IRestoreReport> {
    // A crash during a save leaves only the temporary file behind; the real
    // snapshot (or its absence) is still authoritative.
    await this.#store.cleanupTemporaryFile?.();

    const loaded = await this.#store.load();

    if (loaded.status === "missing") {
      return {
        restored: false,
        rooms: [],
        closedRooms: [],
        sessions: 0,
        gameStats: 0,
        bots: 0,
        reason: "no-snapshot",
      };
    }

    if (loaded.status === "corrupt") {
      console.warn("[state] snapshot rejected", {
        reason: loaded.reason,
        source: loaded.source,
        location: loaded.location,
        documentId: loaded.documentId,
        validationPath: loaded.validationPath,
        quarantinedPath: loaded.quarantinedPath,
      });
      return {
        restored: false,
        rooms: [],
        closedRooms: [],
        sessions: 0,
        gameStats: 0,
        bots: 0,
        reason: loaded.quarantinedPath
          ? `${loaded.reason} (moved to ${loaded.quarantinedPath})`
          : loaded.reason,
      };
    }

    const report = restoreStateSnapshot(io, loaded.state, loaded.savedAt);

    // Everyone was disconnected by the restart itself, so give them a window
    // to come back before the forfeit sweeper touches their battle.
    beginRestartGrace(RESTART_RECONNECT_GRACE_MS);

    this.#lastSavedAt = loaded.savedAt;

    return report;
  }

  /** Test / admin helper: forget the snapshot on disk. */
  async clear(): Promise<void> {
    await this.#store.clear();
  }
}
