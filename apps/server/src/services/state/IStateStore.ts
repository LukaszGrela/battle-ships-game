import type {
  IStateSaveResult,
  IStateSnapshot,
  TStateLoadResult,
} from "./types";

export interface IStateStore {
  readonly filePath?: string;
  save(state: IStateSnapshot): Promise<IStateSaveResult>;
  load(): Promise<TStateLoadResult>;
  clear(): Promise<void>;
  cleanupTemporaryFile?(): Promise<void>;
  close?(): Promise<void>;
}
