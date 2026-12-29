import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('uses safe limits when nothing is set', () => {
    const config = loadConfig({});
    expect(config.workflow.maxAgentAttempts).toBe(3);
    expect(config.workflow.minAutoApproveConfidence).toBe(0.8);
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

  it('treats a blank setting as not set', () => {
    expect(loadConfig({ PORT: '', MAX_AGENT_ATTEMPTS: '  ' })).toEqual(loadConfig({}));
  });

  it('names a wrong setting without repeating its value', () => {
    const load = () => loadConfig({ PORT: 'wrong-value' });
    expect(load).toThrow(/PORT/);
    expect(load).not.toThrow(/wrong-value/);
  });
});

describe('.env.example', () => {
  const example = parseEnv(
    readFileSync(path.resolve(import.meta.dirname, '../../.env.example'), 'utf8'),
  );

  it('works as it is, and matches the built-in defaults', () => {
    expect(loadConfig(example)).toEqual(loadConfig({}));
  });
});
