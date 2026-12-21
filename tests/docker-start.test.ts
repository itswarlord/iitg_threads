import { describe, expect, it } from 'vitest';
// @ts-expect-error -- docker-start.mjs is an untyped ESM script
import { applyEnvUpdates, sanitizeEnvValue } from '../scripts/docker-start.mjs';

describe('scripts/docker-start.mjs helpers', () => {
  it('strips CR/LF and outer whitespace to prevent env line injection', () => {
    expect(sanitizeEnvValue('  sk-test\r\nEVIL=1  ')).toBe('sk-testEVIL=1');
  });

  it('updates matching keys, clears skipped placeholders, and preserves comments', () => {
    const template = [
      '# header',
      'PORT=5000',
      'GEMINI_API_KEY=your_gemini_api_key_here',
      'GEMINI_MODEL=',
      'GROQ_API_KEY=your_groq_api_key_here',
      '',
    ].join('\n');

    const result = applyEnvUpdates(template, {
      GEMINI_API_KEY: 'test-key-value',
      GEMINI_MODEL: 'gemini-2.5-flash',
      GROQ_API_KEY: '',
      OPENROUTER_MODEL: 'openai/gpt-oss-20b:free',
    });

    expect(result).toBe(
      [
        '# header',
        'PORT=5000',
        'GEMINI_API_KEY=test-key-value',
        'GEMINI_MODEL=gemini-2.5-flash',
        'GROQ_API_KEY=',
        '',
        'OPENROUTER_MODEL=openai/gpt-oss-20b:free',
      ].join('\n'),
    );
  });

  it('preserves CRLF line endings', () => {
    const result = applyEnvUpdates('A=1\r\nB=2\r\n', { A: '9' });
    expect(result).toBe('A=9\r\nB=2\r\n');
  });
});
