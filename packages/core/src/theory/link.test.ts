import { describe, expect, it } from 'vitest';
import { theoryLink, theoryTopicFromUrl, urlWithoutTheory } from './index';

describe('theory links', () => {
  it('reads a topic from the fragment', () => {
    expect(theoryTopicFromUrl('https://x.test/hardpoint/#theory=camber')).toBe('camber');
    expect(theoryTopicFromUrl('https://x.test/hardpoint/#susp=abc&theory=roll-center-kinematic')).toBe('roll-center-kinematic');
  });
  it('ignores unknown topics and other fragments', () => {
    expect(theoryTopicFromUrl('https://x.test/hardpoint/#theory=nope')).toBeNull();
    expect(theoryTopicFromUrl('https://x.test/hardpoint/#susp=abc')).toBeNull();
    expect(theoryTopicFromUrl('https://x.test/hardpoint/')).toBeNull();
  });
  it('builds links only for real topics', () => {
    expect(theoryLink('motion-ratio')).toBe('#theory=motion-ratio');
    expect(() => theoryLink('nope')).toThrow();
  });
  it('strips the parameter and keeps the rest', () => {
    expect(urlWithoutTheory('https://x.test/hardpoint/#theory=camber')).toBe('https://x.test/hardpoint/');
    expect(urlWithoutTheory('https://x.test/hardpoint/#a=1&theory=camber')).toBe('https://x.test/hardpoint/#a=1');
  });
});
