import type { BuiltPortableArchive } from './archiveBuilder';

// Compare the exact self-verified archive, not its name, MIME type or only a
// manifest ID. Chunking bounds additional memory for large mobile archives.
const CHUNK_BYTES = 1024 * 1024;

export async function matchesSafetyCopy(archive: BuiltPortableArchive, file: File): Promise<boolean> {
  if (!(file instanceof File) || file.size === 0 || file.size !== archive.byteLength ||
      file.size !== archive.blob.size) return false;
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    const end = Math.min(file.size, offset + CHUNK_BYTES);
    const [expected, actual] = await Promise.all([
      archive.blob.slice(offset, end).arrayBuffer(),
      file.slice(offset, end).arrayBuffer(),
    ]);
    const a = new Uint8Array(expected);
    const b = new Uint8Array(actual);
    if (a.length !== b.length || a.some((byte, index) => byte !== b[index])) return false;
  }
  return true;
}
