import { describe, expect, it } from 'vitest';

import {
  isDeepSeekFamily,
  isDeepSeekFamilyModel,
  isDeepSeekThinkingEligibleModel,
  isDeepSeekV4FamilyModel,
} from './modelId';

describe('DeepSeek family predicates', () => {
  it('matches the DeepSeek family name case-insensitively, with trimmed input', () => {
    expect(isDeepSeekFamily('deepseek')).toBe(true);
    expect(isDeepSeekFamily('DeepSeek')).toBe(true);
    expect(isDeepSeekFamily('  DEEPSEEK  ')).toBe(true);
    expect(isDeepSeekFamily('lobehub')).toBe(false);
    expect(isDeepSeekFamily('openai')).toBe(false);
    expect(isDeepSeekFamily(undefined)).toBe(false);
    expect(isDeepSeekFamily(null)).toBe(false);
    expect(isDeepSeekFamily('')).toBe(false);
  });

  it('matches deepseek-flash-latest through family=deepseek', () => {
    expect(isDeepSeekV4FamilyModel('deepseek-flash-latest', 'deepseek')).toBe(true);
    expect(isDeepSeekThinkingEligibleModel('deepseek-flash-latest', 'deepseek')).toBe(true);
    expect(isDeepSeekFamilyModel('deepseek-flash-latest', 'deepseek')).toBe(true);
    expect(isDeepSeekV4FamilyModel('deepseek-flash-latest', 'DeepSeek')).toBe(true);
  });

  it('keeps the id-only behaviour unchanged when no family is supplied', () => {
    expect(isDeepSeekV4FamilyModel('deepseek-flash-latest')).toBe(false);
    expect(isDeepSeekThinkingEligibleModel('deepseek-flash-latest')).toBe(false);
    expect(isDeepSeekFamilyModel('deepseek-flash-latest')).toBe(false);

    expect(isDeepSeekV4FamilyModel('deepseek-v4-pro')).toBe(true);
    expect(isDeepSeekV4FamilyModel('deepseek-v4-flash')).toBe(true);
    expect(isDeepSeekV4FamilyModel('openrouter/deepseek-flash')).toBe(true);
    expect(isDeepSeekV4FamilyModel('deepseek-flash')).toBe(true);
    expect(isDeepSeekThinkingEligibleModel('deepseek-reasoner')).toBe(true);
    expect(isDeepSeekThinkingEligibleModel('deepseek-chat')).toBe(false);
  });

  it('does not let a non-deepseek family match deepseek-flash-latest', () => {
    expect(isDeepSeekV4FamilyModel('deepseek-flash-latest', 'lobehub')).toBe(false);
    expect(isDeepSeekThinkingEligibleModel('deepseek-flash-latest', 'openai')).toBe(false);
    expect(isDeepSeekFamilyModel('deepseek-flash-latest', 'qwen')).toBe(false);
  });
});
