import { create } from "zustand";

interface IInviteShareStore {
  shareOpen: boolean;
  setShareOpen: (open: boolean) => void;
}

export const useInviteShareStore = create<IInviteShareStore>((set) => ({
  shareOpen: false,
  setShareOpen: (shareOpen) => set({ shareOpen }),
}));
