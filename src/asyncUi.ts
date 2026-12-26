import { Notice } from "obsidian";

export function asyncUi<Args extends unknown[]>(action: (...args: Args) => Promise<void>): (...args: Args) => void {
  return (...args) => {
    void action(...args).catch((error: unknown) => {
      new Notice(error instanceof Error ? error.message : String(error));
    });
  };
}
