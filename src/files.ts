// The PDFs: the uploaded original and the signed copy, kept in Whisk storage (storage: true).
// Run without Whisk (WHISK_STORAGE_ENDPOINT unset), they go to a folder under /tmp instead, so
// every screen works on a laptop.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type Store = Readonly<{ put: (key: string, bytes: Uint8Array) => Promise<void>; get: (key: string) => Promise<Uint8Array> }>;

const s3Store = async (): Promise<Store> => {
  // The SDK is CommonJS; bundled, its exports can arrive under default.
  const mod = await import("@aws-sdk/client-s3");
  const { S3Client, PutObjectCommand, GetObjectCommand } = ("S3Client" in mod ? mod : (mod as unknown as { default: typeof mod }).default) as typeof mod;
  const client = new S3Client({
    endpoint: process.env.WHISK_STORAGE_ENDPOINT,
    region: process.env.WHISK_STORAGE_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.WHISK_STORAGE_ACCESS_KEY ?? "", secretAccessKey: process.env.WHISK_STORAGE_SECRET_KEY ?? "" },
  });
  const Bucket = process.env.WHISK_STORAGE_BUCKET;
  const full = (key: string) => `${(process.env.WHISK_STORAGE_PREFIX ?? "").replace(/\/?$/, "/")}${key}`.replace(/^\//, "");
  return {
    put: async (key, bytes) => {
      await client.send(new PutObjectCommand({ Bucket, Key: full(key), Body: bytes, ContentType: "application/pdf" }), { abortSignal: AbortSignal.timeout(30_000) });
    },
    get: async (key) => {
      const res = await client.send(new GetObjectCommand({ Bucket, Key: full(key) }), { abortSignal: AbortSignal.timeout(30_000) });
      return res.Body!.transformToByteArray();
    },
  };
};

const diskStore = (root: string): Store => ({
  put: async (key, bytes) => {
    const path = join(root, key.replace(/\.\./g, ""));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  },
  get: async (key) => new Uint8Array(await readFile(join(root, key.replace(/\.\./g, "")))),
});

let store: Promise<Store> | undefined;
const files = () => (store ??= process.env.WHISK_STORAGE_ENDPOINT ? s3Store() : Promise.resolve(diskStore("/tmp/sign-files")));

export const putFile = async (key: string, bytes: Uint8Array) => (await files()).put(key, bytes);
export const getFile = async (key: string) => (await files()).get(key);

export const originalKey = (docId: string) => `documents/${docId}/original.pdf`;
export const signedKey = (docId: string) => `documents/${docId}/signed.pdf`;
