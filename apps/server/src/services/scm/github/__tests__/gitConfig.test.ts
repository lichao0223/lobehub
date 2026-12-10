// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  gitConfigEnv,
  GITHUB_PAT_CREDENTIAL_HELPER,
  GITHUB_PAT_GIT_ENV,
  githubPatGitConfig,
  withGitConfigEntries,
} from '../gitConfig';

describe('githubPatGitConfig', () => {
  it('names the token through the environment instead of embedding it', () => {
    const config = githubPatGitConfig();

    // The helper is what git stores; the secret must not be part of it, or it
    // would follow every command into a transcript, a snapshot or a log.
    expect(config).toEqual([
      ['credential.helper', ''],
      ['credential.https://github.com.helper', GITHUB_PAT_CREDENTIAL_HELPER],
    ]);
    expect(GITHUB_PAT_CREDENTIAL_HELPER).toContain('$GITHUB_TOKEN');
  });

  it('turns off the interactive prompt so a wrong token fails instead of hanging', () => {
    expect(GITHUB_PAT_GIT_ENV.GIT_TERMINAL_PROMPT).toBe('0');
  });
});

describe('gitConfigEnv', () => {
  it('numbers the pairs git reads', () => {
    expect(
      gitConfigEnv([
        ['a', '1'],
        ['b', '2'],
      ]),
    ).toEqual({
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'a',
      GIT_CONFIG_KEY_1: 'b',
      GIT_CONFIG_VALUE_0: '1',
      GIT_CONFIG_VALUE_1: '2',
    });
  });

  it('adds nothing when there are no pairs', () => {
    expect(gitConfigEnv([])).toEqual({});
  });
});

describe('withGitConfigEntries', () => {
  it('appends to the pairs a command already carries', () => {
    // One command can act on a TFS checkout and a GitHub one, and git reads a
    // single `GIT_CONFIG_COUNT` — the second credential has to be numbered
    // after the first, never written beside it.
    const merged = withGitConfigEntries(
      {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'credential.tfs.helper',
        GIT_CONFIG_VALUE_0: '!f() { … }; f',
        KEEP: 'me',
      },
      [
        ['credential.helper', ''],
        ['credential.https://github.com.helper', GITHUB_PAT_CREDENTIAL_HELPER],
      ],
      { GITHUB_TOKEN: 'secret' },
    );

    expect(merged).toMatchObject({
      GITHUB_TOKEN: 'secret',
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'credential.tfs.helper',
      GIT_CONFIG_KEY_1: 'credential.helper',
      GIT_CONFIG_KEY_2: 'credential.https://github.com.helper',
      GIT_CONFIG_VALUE_0: '!f() { … }; f',
      GIT_CONFIG_VALUE_1: '',
      KEEP: 'me',
    });
  });

  it('drops a stale count that would otherwise disagree with its keys', () => {
    const merged = withGitConfigEntries({ GIT_CONFIG_COUNT: '3' }, [['a', '1']]);

    expect(merged.GIT_CONFIG_COUNT).toBe('1');
    expect(merged.GIT_CONFIG_KEY_0).toBe('a');
    expect(merged.GIT_CONFIG_KEY_1).toBeUndefined();
  });

  it('keeps the extra env when there is no git config at all', () => {
    expect(withGitConfigEntries(undefined, [], { GITHUB_TOKEN: 't' })).toEqual({
      GITHUB_TOKEN: 't',
    });
  });
});
