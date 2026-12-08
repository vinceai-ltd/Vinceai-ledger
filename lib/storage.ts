import { promises as fs } from "node:fs";
import path from "node:path";
import { getCfEnv } from "./cf-env";

export interface StorageAdapter {
  readonly backendName: "r2" | "kv" | "local";
  put(key: string, data: Uint8Array, mimeType: string): Promise<string>;
  get(key: string): Promise<Uint8Array>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

/**
 * Cloudflare R2 adapter (used automatically when DOCS_BUCKET R2 binding is present).
 */
export class R2StorageAdapter implements StorageAdapter {
  readonly backendName = "r2" as const;
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, data: Uint8Array, mimeType: string): Promise<string> {
    await this.bucket.put(key, data, {
      httpMetadata: { contentType: mimeType },
    });
    return key;
  }

  async get(key: string): Promise<Uint8Array> {
    const obj = await this.bucket.get(key);
    if (!obj) throw new Error(`File not found in R2: ${key}`);
    return new Uint8Array(await obj.arrayBuffer());
  }

  async exists(key: string): Promise<boolean> {
    const head = await this.bucket.head(key);
    return head !== null;
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }
}

/**
 * Cloudflare Workers KV adapter (supports binary ArrayBuffer values up to 25 MiB).
 */
export class KvStorageAdapter implements StorageAdapter {
  readonly backendName = "kv" as const;
  constructor(private readonly kv: KVNamespace) {}

  async put(key: string, data: Uint8Array, mimeType: string): Promise<string> {
    const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
    copy.set(data);
    await this.kv.put(key, copy.buffer, { metadata: { mimeType } });
    return key;
  }

  async get(key: string): Promise<Uint8Array> {
    const buf = await this.kv.get(key, "arrayBuffer");
    if (!buf) throw new Error(`File not found in KV: ${key}`);
    return new Uint8Array(buf);
  }

  async exists(key: string): Promise<boolean> {
    const { value } = await this.kv.getWithMetadata(key, "arrayBuffer");
    return value !== null;
  }

  async delete(key: string): Promise<void> {
    await this.kv.delete(key);
  }
}

/**
 * Local disk storage adapter under ./uploads/ for Node.js development/tests.
 */
export class LocalStorageAdapter implements StorageAdapter {
  readonly backendName = "local" as const;
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = path.resolve(baseDir ?? path.join(process.cwd(), "uploads"));
  }

  private resolveSafePath(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    const resolved = path.resolve(this.baseDir, cleanKey);
    if (
      !resolved.startsWith(this.baseDir + path.sep) &&
      resolved !== this.baseDir
    ) {
      throw new Error("Invalid storage key: path traversal detected");
    }
    return resolved;
  }

  async put(key: string, data: Uint8Array, _mimeType: string): Promise<string> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, data);
    return key;
  }

  async get(key: string): Promise<Uint8Array> {
    const targetPath = this.resolveSafePath(key);
    const buf = await fs.readFile(targetPath);
    return new Uint8Array(buf);
  }

  async exists(key: string): Promise<boolean> {
    try {
      const targetPath = this.resolveSafePath(key);
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      const targetPath = this.resolveSafePath(key);
      await fs.unlink(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }
}

export function getStorage(): StorageAdapter {
  const env = getCfEnv();
  if (env.DOCS_BUCKET) {
    return new R2StorageAdapter(env.DOCS_BUCKET);
  }
  if (env.DOCS_KV) {
    return new KvStorageAdapter(env.DOCS_KV);
  }
  return new LocalStorageAdapter();
}
