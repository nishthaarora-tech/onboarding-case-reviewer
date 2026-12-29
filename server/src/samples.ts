import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type CaseRecord, caseRecordSchema } from '@onboarding/shared';
import { z } from 'zod';
import type { CaseRepository } from './db/case-repository.ts';

const SAMPLES_DIR = path.resolve(import.meta.dirname, '../samples');

export function loadSamples(): CaseRecord[] {
  return readdirSync(SAMPLES_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => {
      const json: unknown = JSON.parse(readFileSync(path.join(SAMPLES_DIR, file), 'utf8'));
      const result = caseRecordSchema.safeParse(json);
      if (!result.success) {
        throw new Error(`Invalid sample ${file}:\n${z.prettifyError(result.error)}`);
      }
      return result.data;
    });
}

/** Safe to run again: samples that are already saved are left alone. */
export function seedSamples(cases: CaseRepository, now: Date): number {
  return loadSamples().filter((sample) => cases.add(sample, now)).length;
}
