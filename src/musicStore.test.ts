import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodedBacking, releaseBacking } from './musicStore';

/** What the audio database holds for every song; the fake answers one get per transaction. */
let stored: Blob | undefined;
const fakeDb = {
  open() {
    const r: any = {
      result: {
        close() {},
        transaction() {
          const t: any = { objectStore: () => ({ get: () => ({ result: stored }) }) };
          setTimeout(() => t.oncomplete());
          return t;
        },
      },
    };
    setTimeout(() => r.onsuccess());
    return r;
  },
};
const context = (decode = async () => ({ duration: 6 })) => ({ decodeAudioData: vi.fn(decode) }) as unknown as BaseAudioContext & { decodeAudioData: ReturnType<typeof vi.fn> };

describe('decodedBacking', () => {
  beforeEach(() => {
    stored = new Blob(['audio']);
    releaseBacking();
    vi.stubGlobal('indexedDB', fakeDb);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('decodes once for everyone who asks, also while it is still decoding', async () => {
    const ctx = context();
    const [a, b] = await Promise.all([decodedBacking('s', ctx), decodedBacking('s', ctx)]);
    expect(a).toBe(b);
    expect(await decodedBacking('s', ctx)).toBe(a);
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1);
  });

  it('looks again after finding no audio (it may have been attached in another window)', async () => {
    stored = undefined;
    expect(await decodedBacking('s', context())).toBeNull();
    stored = new Blob(['audio']);
    expect(await decodedBacking('s', context())).toEqual({ duration: 6 });
  });

  it('tries again after a failure', async () => {
    await expect(decodedBacking('s', context(() => Promise.reject(new Error('bad audio'))))).rejects.toThrow('bad audio');
    expect(await decodedBacking('s', context())).toEqual({ duration: 6 });
  });

  it('lets go of the audio when released', async () => {
    const ctx = context();
    await decodedBacking('s', ctx);
    releaseBacking();
    await decodedBacking('s', ctx);
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(2);
  });
});
