/**
 * Alerts about the state of the server.
 *
 * The server cannot watch itself, so the few conditions that really matter
 * (the state cannot be written anymore) are turned into alerts: they are
 * logged, and optionally sent to a webhook (Slack, Discord, a custom
 * endpoint) so somebody outside of the box notices them.
 */

export type TAlertSeverity = "info" | "warning" | "critical";

export interface IAlert {
  name: string;
  severity: TAlertSeverity;
  message: string;
  details?: Record<string, unknown>;
  at: string;
}

export interface IAlertSink {
  send: (alert: IAlert) => void | Promise<void>;
}

export interface IAlertManagerOptions {
  sink: IAlertSink;
  /** Consecutive failed saves that raise an alert. */
  saveFailureThreshold: number;
  /** A successful save older than this raises a "stale save" alert. */
  staleSaveMs: number;
  /** Minimal distance between two identical alerts. */
  cooldownMs?: number;
  /** Injectable clock. */
  now?: () => number;
}

const DEFAULT_COOLDOWN_MS = 60 * 1000;

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
};

/** Writes the alert into the server log. */
export const createLogAlertSink = (): IAlertSink => ({
  send: (alert) => {
    const prefix =
      alert.severity === "critical"
        ? "[alert] CRITICAL"
        : alert.severity === "warning"
          ? "[alert] WARNING"
          : "[alert] INFO";
    console.error(prefix, alert.name, "-", alert.message, alert.details ?? "");
  },
});

/**
 * Sends the alert to a webhook. The request must never delay the server, so
 * the failure is only logged.
 */
export const createWebhookAlertSink = (
  url: string,
  timeoutMs = 5_000,
): IAlertSink => ({
  send: (alert) => {
    void fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(alert),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((error) => {
      console.error("[alert] webhook failed:", error);
    });
  },
});

/** Logs the alert and forwards it to the webhook, when one is configured. */
export const createAlertSink = (webhookUrl?: string): IAlertSink => {
  const logSink = createLogAlertSink();
  if (!webhookUrl) return logSink;

  const webhookSink = createWebhookAlertSink(webhookUrl);
  return {
    send: (alert) => {
      logSink.send(alert);
      return webhookSink.send(alert);
    },
  };
};

export class AlertManager {
  readonly #sink: IAlertSink;
  readonly #saveFailureThreshold: number;
  readonly #staleSaveMs: number;
  readonly #cooldownMs: number;
  readonly #now: () => number;

  #consecutiveSaveFailures = 0;
  #lastSuccessfulSaveAt?: number;
  readonly #lastFiredAt = new Map<string, number>();
  readonly #recent: IAlert[] = [];

  constructor(options: IAlertManagerOptions) {
    this.#sink = options.sink;
    this.#saveFailureThreshold = Math.max(1, options.saveFailureThreshold);
    this.#staleSaveMs = options.staleSaveMs;
    this.#cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.#now = options.now ?? Date.now;
  }

  /** The alerts raised so far, newest last. */
  get alerts(): IAlert[] {
    return [...this.#recent];
  }

  get consecutiveSaveFailures(): number {
    return this.#consecutiveSaveFailures;
  }

  get lastSuccessfulSaveAt(): number | undefined {
    return this.#lastSuccessfulSaveAt;
  }

  recordSaveSuccess(): void {
    const hadFailures = this.#consecutiveSaveFailures > 0;
    this.#consecutiveSaveFailures = 0;
    this.#lastSuccessfulSaveAt = this.#now();

    if (hadFailures) {
      this.#fire({
        name: "state.save.recovered",
        severity: "info",
        message: "the state can be written again",
      });
    }
  }

  recordSaveFailure(error: unknown): void {
    this.#consecutiveSaveFailures += 1;

    if (this.#consecutiveSaveFailures < this.#saveFailureThreshold) return;

    this.#fire({
      name: "state.save.failing",
      severity: "critical",
      message: `the state could not be written ${this.#consecutiveSaveFailures} times in a row`,
      details: { error: errorMessage(error) },
    });
  }

  /**
   * Raises a "the snapshot is stale" alert when no save succeeded for too
   * long. Called by the housekeeping pass.
   */
  checkStaleSave(): void {
    if (this.#lastSuccessfulSaveAt === undefined) return;

    const age = this.#now() - this.#lastSuccessfulSaveAt;
    if (age < this.#staleSaveMs) return;

    this.#fire({
      name: "state.save.stale",
      severity: "warning",
      message: `no successful state save for ${Math.round(age / 1000)} s`,
      details: { staleForMs: age },
    });
  }

  #fire(alert: Omit<IAlert, "at">): void {
    const now = this.#now();
    const lastFired = this.#lastFiredAt.get(alert.name);
    if (lastFired !== undefined && now - lastFired < this.#cooldownMs) return;
    this.#lastFiredAt.set(alert.name, now);

    const full: IAlert = { ...alert, at: new Date(now).toISOString() };
    this.#recent.push(full);
    if (this.#recent.length > 50) this.#recent.shift();

    try {
      void this.#sink.send(full);
    } catch (error) {
      console.error("[alert] sink failed:", error);
    }
  }
}
