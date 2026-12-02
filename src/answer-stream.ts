const markers = ['<think>', '</think>'];

export class AnswerStream {
  private pending = '';

  constructor(private hidden = false) {}

  push(delta: string) {
    this.pending += delta;
    let visible = '';
    while (this.pending) {
      const match = /<\/?think>/i.exec(this.pending);
      if (!match) {
        const input = this.pending.toLowerCase();
        let tail = Math.min(this.pending.length, markers[1].length - 1);
        while (tail && !markers.some((marker) => marker.startsWith(input.slice(-tail)))) tail--;
        if (!this.hidden) visible += this.pending.slice(0, this.pending.length - tail);
        this.pending = tail ? this.pending.slice(-tail) : '';
        break;
      }
      if (!this.hidden) visible += this.pending.slice(0, match.index);
      this.hidden = match[0][1] !== '/';
      this.pending = this.pending.slice(match.index + match[0].length);
    }
    return visible;
  }

  finish() {
    return this.hidden ? '' : this.pending;
  }
}

// Small models sometimes cycle through the same sentences until the token limit. Returns where the
// repetition starts (the second copy) once a long sentence or line has appeared three times outside code.
export function repetitionStart(text: string) {
  const code = [...text.matchAll(/```[\s\S]*?(?:```|$)/g)].map(({ index, 0: block }) => [index, index + block.length]);
  const seen = new Map<string, number[]>();
  for (const match of text.matchAll(/[^\n.!?]+[.!?]*/g)) {
    const start = match.index + match[0].length - match[0].trimStart().length;
    const key = match[0].trim().toLowerCase().replace(/\s+/g, ' ');
    if (key.length < 24 || code.some(([from, to]) => start >= from && start < to)) continue;
    const at = [...(seen.get(key) ?? []), start];
    if (at.length >= 3) return at[1];
    seen.set(key, at);
  }
}
