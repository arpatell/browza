export const activityLabels = {
  attachments: 'Reading attached text',
  imageText: 'Checking for readable image text',
  vision: 'Analyzing the image locally',
  context: 'Using earlier messages in this chat',
  calculationPlan: 'Choosing numbers and operations',
  calculation: 'Using the local calculator',
  searchPlan: 'Preparing a web search',
  search: 'Looking up web sources',
  savedWeb: 'Using saved web results',
  code: 'Working on the requested code',
  comparison: 'Comparing the requested options',
  reasoning: 'Running the model with reasoning enabled',
  local: 'Working on the request on this device',
  answer: 'Writing the answer',
} as const;

export type ResponseActivity = keyof typeof activityLabels;

export function restoreActivity(value: unknown): ResponseActivity[] | undefined {
  if (!Array.isArray(value)) return;
  return [...new Set(value.slice(0, Object.keys(activityLabels).length).filter(
    (step): step is ResponseActivity => typeof step === 'string' && Object.hasOwn(activityLabels, step),
  ))];
}
