import { describe, expect, it } from 'vitest';
import { citedSources, mergeSearchResults, readWebSource, relevantResults, searchIntent, searchQuery } from '../../src/web-search';

const node = { title: 'Node.js release notes', url: 'https://nodejs.org/en/blog', snippet: 'The latest Node version adds new features.' };
const python = { title: 'Python downloads', url: 'https://www.python.org/downloads/', snippet: 'Get the latest Python release.' };
const other = { title: 'Gardening tips', url: 'https://example.com/garden', snippet: 'Grow tomatoes in summer.' };

describe('web search', () => {
  it('drops filler words from the search query', () => {
    expect(searchQuery('What is the latest version of Node.js?')).toBe('latest version node js');
  });

  it('keeps only results about the question', () => {
    expect(relevantResults([node, other], 'What is Node?')).toEqual([node]);
  });

  it('keeps only cited sources and renumbers the citations', () => {
    expect(citedSources('Python leads [3], then Node [1].', [node, other, python])).toEqual({
      text: 'Python leads [1], then Node [2].',
      sources: [python, node],
    });
    expect(citedSources('No citations here.', [node]).sources).toEqual([]);
  });

  it('searches for fresh facts but not for personal or offline requests', () => {
    expect(searchIntent('What is the weather in Paris today?')).toMatchObject({ requiresFreshness: true });
    expect(searchIntent('Write me a poem about autumn')).toBeUndefined();
    expect(searchIntent('What is the latest Node release? Do not search the web.')).toBeUndefined();
  });

  it('interleaves result lists without duplicates', () => {
    expect(mergeSearchResults([[node, python], [node, other]])).toEqual([node, python, other]);
  });

  it('rejects unsafe links from search results', () => {
    expect(readWebSource({ title: 'Bad', url: 'javascript:alert(1)' })).toEqual([]);
    expect(readWebSource({ title: 'Login', url: 'https://user:pass@example.com' })).toEqual([]);
    expect(readWebSource({ title: 'Good', url: 'https://example.com' })).toEqual([{ title: 'Good', url: 'https://example.com/' }]);
  });
});
