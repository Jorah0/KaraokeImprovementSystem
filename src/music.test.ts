import { describe, expect, it } from 'vitest';
import { backingSchedule, MAX_LINKS, readBackingMeta, readLinkStore, searchLinks, toLink } from './music';

describe('toLink', () => {
  it.each([
    ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 'Spotify'],
    ['https://www.youtube.com/watch?v=abc', 'YouTube'],
    ['https://youtu.be/abc', 'YouTube'],
    ['https://music.apple.com/us/album/x/1', 'Apple Music'],
    ['https://soundcloud.com/a/b', 'SoundCloud'],
    ['https://www.deezer.com/track/1', 'Deezer'],
    ['https://tidal.com/browse/track/1', 'TIDAL'],
    ['https://someband.bandcamp.com/track/x', 'Bandcamp'],
    ['https://www.example.org/song', 'example.org'],
  ])('labels %s as %s', (url, label) => {
    expect(toLink(url)).toEqual({ label, url });
  });

  it('adds https:// to a pasted address without one, and trims it', () => {
    expect(toLink('  open.spotify.com/track/1 ')).toEqual({ label: 'Spotify', url: 'https://open.spotify.com/track/1' });
  });

  it('takes host:port/path without a scheme as a web address', () => {
    expect(toLink('example.com:8080/song')).toEqual({ label: 'example.com', url: 'https://example.com:8080/song' });
  });

  it.each([
    ['javascript:alert(1)'],
    ['file:///C:/Windows/system32'],
    ['spotify:track:1'],
    ['not a link'],
    [''],
    ['https://' + 'a'.repeat(600) + '.com'],
  ])('refuses %s', (raw) => {
    expect(() => toLink(raw)).toThrow();
  });
});

describe('searchLinks', () => {
  it('searches Spotify, YouTube and Apple Music for the song title', () => {
    const links = searchLinks('Twinkle, Twinkle & Stars');
    expect(links.map((l) => l.label)).toEqual(['Spotify', 'YouTube', 'Apple Music']);
    expect(links[0].url).toBe('https://open.spotify.com/search/Twinkle%2C%20Twinkle%20%26%20Stars');
    expect(links[1].url).toBe('https://www.youtube.com/results?search_query=Twinkle%2C%20Twinkle%20%26%20Stars');
    expect(links[2].url).toBe('https://music.apple.com/search?term=Twinkle%2C%20Twinkle%20%26%20Stars');
  });

  it('leaves out words that would only confuse a search, like "(traditional)"', () => {
    expect(searchLinks('Twinkle (traditional)')[0].url).toBe('https://open.spotify.com/search/Twinkle');
  });
});

describe('stored links', () => {
  it('keeps valid links per song, at most MAX_LINKS, and drops anything else', () => {
    const many = Array.from({ length: MAX_LINKS + 3 }, (_, i) => ({ label: 'x', url: `https://a.com/${i}` }));
    const raw = JSON.stringify({ s1: many, s2: [{ label: 'bad', url: 'javascript:1' }, { url: 'https://youtu.be/x' }], s3: 'junk' });
    const store = readLinkStore(raw);
    expect(store.s1).toHaveLength(MAX_LINKS);
    expect(store.s2).toEqual([{ label: 'YouTube', url: 'https://youtu.be/x' }]); // relabelled from the address
    expect(store.s3).toBeUndefined();
    expect(readLinkStore('{broken')).toEqual({});
  });
});

describe('backing tracks', () => {
  it('a positive offset starts the file that many seconds in, at the song start', () => {
    expect(backingSchedule(10, 3.5)).toEqual({ when: 10, from: 3.5 });
  });

  it('a negative offset starts the file from its beginning, that much later', () => {
    expect(backingSchedule(10, -2)).toEqual({ when: 12, from: 0 });
  });

  it('reads stored backing details, dropping bad entries', () => {
    const raw = JSON.stringify({ a: { name: 'take.mp3', offset: 1.25 }, b: { name: 'x.mp3', offset: 'no' }, c: { offset: 1 }, d: { name: 'y.wav', offset: 999 } });
    expect(readBackingMeta(raw)).toEqual({ a: { name: 'take.mp3', offset: 1.25 } });
  });
});
