const inputByPath = new Map<string, ArrayBuffer>();

export function withMdictInput<T>(path: string, bytes: ArrayBuffer, parse: () => T): T {
  inputByPath.set(path, bytes);
  try {
    return parse();
  } finally {
    inputByPath.delete(path);
  }
}

// The ESM parser consumes synchronous byte ranges after Vault.readBinary finishes.
export class FileScanner {
  private bytes: ArrayBuffer;

  constructor(path: string) {
    const bytes = inputByPath.get(path);
    if (!bytes) throw new Error("Dictionary bytes are unavailable.");
    this.bytes = bytes;
  }

  readBuffer(offset: number, length: number): Uint8Array {
    this.checkRange(offset, length);
    return new Uint8Array(this.bytes, offset, length).slice();
  }

  readNumber(offset: number, length: number): DataView {
    this.checkRange(offset, length);
    return new DataView(this.bytes, offset, length);
  }

  close(): void {
    this.bytes = new ArrayBuffer(0);
  }

  private checkRange(offset: number, length: number): void {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)
      || offset < 0 || length < 0 || length > this.bytes.byteLength - offset) {
      throw new Error("Dictionary data is incomplete or invalid.");
    }
  }
}
