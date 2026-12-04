import { describe, expect, it } from 'vitest';
import { AnswerStream } from '../../src/answer-stream';

describe('answer stream', () => {
  it('hides reasoning between think tags, even when tags arrive in pieces', () => {
    const stream = new AnswerStream();
    const visible = ['<thi', 'nk>planning the reply</th', 'ink>Hello', ' there'].map((delta) => stream.push(delta)).join('') + stream.finish();
    expect(visible).toBe('Hello there');
  });

  it('can start inside hidden reasoning', () => {
    const stream = new AnswerStream(true);
    expect(stream.push('private notes</think>Answer') + stream.finish()).toBe('Answer');
  });
});
