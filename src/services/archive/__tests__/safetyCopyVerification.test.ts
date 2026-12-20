import { describe, expect, it } from 'vitest';
import { buildValidArchivePayload } from '../../../domain/archive/__tests__/fixtures';
import { matchesSafetyCopy } from '../safetyCopyVerification';
import type { BuiltPortableArchive } from '../archiveBuilder';

async function archive(bytes: Uint8Array<ArrayBuffer>): Promise<BuiltPortableArchive> {
  const payload = await buildValidArchivePayload();
  return {
    blob: new Blob([bytes]), filename: 'safety.aura', manifest: payload.manifest,
    encrypted: true, byteLength: bytes.byteLength,
  };
}

describe('matchesSafetyCopy', () => {
  it('matches exact bytes across chunks irrespective of the selected filename', async () => {
    const bytes = new Uint8Array(1024 * 1024 + 3).fill(17);
    const expected = await archive(bytes);
    expect(await matchesSafetyCopy(expected, new File([bytes], 'renamed.aura'))).toBe(true);
    bytes[bytes.length - 1] = 18;
    expect(await matchesSafetyCopy(expected, new File([bytes], 'safety.aura'))).toBe(false);
  });

  it('rejects empty or truncated files', async () => {
    const expected = await archive(new Uint8Array([1, 2, 3]));
    expect(await matchesSafetyCopy(expected, new File([], 'safety.aura'))).toBe(false);
    expect(await matchesSafetyCopy(expected, new File([new Uint8Array([1, 2])], 'safety.aura'))).toBe(false);
  });
});
