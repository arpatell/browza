import type { ChatMessage } from './inference';

function escapeQwenControl(text: string) {
  return text.replace(/<(?:\|[^\n<>|]+\||\/?think)>/gi, (tag) => `&lt;${tag.slice(1)}`);
}

export function qwenReasoningPrompt(messages: ChatMessage[]) {
  return messages.map(({ role, content }) =>
    `<|im_start|>${role}\n${escapeQwenControl(content)}<|im_end|>\n`,
  ).join('') + '<|im_start|>assistant\n<think>\n';
}

// Opens the private reasoning with a cue to stay brief. Small models otherwise spend the
// whole reasoning budget restating the question.
export const reasoningOpening = 'I will reason briefly and check the key step.\n';

// Closes reasoning that ran out of budget so the model stops deliberating and answers.
export function closeReasoning(thought: string, truncated: boolean) {
  const body = thought.replace(/<\/think>\s*$/, '').trimEnd();
  return truncated ? `${body}\n\nI have reasoned enough. I will now give only the final answer in the requested format.\n</think>\n\n` : `${body}\n</think>\n\n`;
}
