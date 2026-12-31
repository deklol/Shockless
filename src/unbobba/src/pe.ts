// Minimal PE32+ reader: just enough to find sections and read bytes at a virtual address.

export interface Section {
  va: number;
  raw: number;
  size: number;
}

export class PE {
  readonly base: number;
  readonly sections = new Map<string, Section>();

  constructor(readonly data: Buffer) {
    const pe = data.readUInt32LE(0x3c);
    if (data.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file');
    const nsec = data.readUInt16LE(pe + 6);
    const optsize = data.readUInt16LE(pe + 20);
    const opt = pe + 24;
    if (data.readUInt16LE(opt) !== 0x20b) throw new Error('not PE32+');
    this.base = Number(data.readBigUInt64LE(opt + 24));
    for (let i = 0; i < nsec; i++) {
      const s = opt + optsize + 40 * i;
      const name = data.toString('latin1', s, s + 8).replace(/\0+$/, '');
      const vsize = data.readUInt32LE(s + 8);
      const rva = data.readUInt32LE(s + 12);
      const rawsize = data.readUInt32LE(s + 16);
      const raw = data.readUInt32LE(s + 20);
      this.sections.set(name, { va: this.base + rva, raw, size: Math.min(vsize, rawsize) });
    }
  }

  section(name: string): { va: number; bytes: Buffer } {
    const s = this.sections.get(name);
    if (!s) throw new Error(`no ${name} section`);
    return { va: s.va, bytes: this.data.subarray(s.raw, s.raw + s.size) };
  }

  /** `n` bytes at `va`, or null when they don't lie inside one section. */
  read(va: number, n: number): Buffer | null {
    for (const s of this.sections.values()) {
      if (s.va <= va && va + n <= s.va + s.size) {
        const at = s.raw + va - s.va;
        return this.data.subarray(at, at + n);
      }
    }
    return null;
  }
}
