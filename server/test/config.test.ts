import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('uses mock AI and safe limits when nothing is set', () => {
    const config = loadConfig({});
    expect(config.ai).toEqual({ provider: 'mock' });
    expect(config.workflow.maxAgentAttempts).toBe(3);
    expect(config.workflow.minAutoApproveConfidence).toBe(0.8);
  });

  it('refuses the real LLM without a key, including a blank one', () => {
    expect(() => loadConfig({ AI_PROVIDER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => loadConfig({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: '' })).toThrow(
      /ANTHROPIC_API_KEY/,
    );
  });

  it('allows a stricter approval threshold but never a looser one', () => {
    const stricter = loadConfig({ MIN_AUTO_APPROVE_CONFIDENCE: '0.95' });
    expect(stricter.workflow.minAutoApproveConfidence).toBe(0.95);
    expect(() => loadConfig({ MIN_AUTO_APPROVE_CONFIDENCE: '0.5' })).toThrow(
      /MIN_AUTO_APPROVE_CONFIDENCE/,
    );
  });

  it('does not allow unlimited retries', () => {
    expect(() => loadConfig({ MAX_AGENT_ATTEMPTS: '100' })).toThrow(/MAX_AGENT_ATTEMPTS/);
  });

  it('never prints the API key in an error', () => {
    const load = () => loadConfig({ ANTHROPIC_API_KEY: 'fake-test-value', PORT: 'abc' });
    expect(load).toThrow(/PORT/);
    expect(load).not.toThrow(/fake-test-value/);
  });
});

describe('.env.example', () => {
  const example = parseEnv(
    readFileSync(path.resolve(import.meta.dirname, '../../.env.example'), 'utf8'),
  );

  it('works as it is and matches the built-in defaults', () => {
    expect(loadConfig(example)).toEqual(loadConfig({}));
  });

  it('contains no API key', () => {
    expect(example['ANTHROPIC_API_KEY']).toBe('');
  });
});
