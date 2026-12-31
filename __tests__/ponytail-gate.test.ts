import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HOOKS_JSON_PATH = path.join(REPO_ROOT, '.agents', 'hooks.json');
const HOOK_SCRIPT_PATH = path.join(REPO_ROOT, '.agents', 'hooks', 'ponytail-gate.mjs');

function runHook(input: unknown): Record<string, unknown> {
  const stdin = typeof input === 'string' ? input : JSON.stringify(input);
  const stdout = execFileSync(process.execPath, [HOOK_SCRIPT_PATH], {
    input: stdin,
    encoding: 'utf8',
    cwd: path.join(REPO_ROOT, '.agents'),
  });
  return JSON.parse(stdout) as Record<string, unknown>;
}

describe('ponytail-before-edit hook', () => {
  let tmpDir: string;
  let artifactDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-gate-test-'));
    artifactDir = path.join(tmpDir, 'artifacts');
    fs.mkdirSync(artifactDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('has valid hooks.json wiring to the hook script', () => {
    const config = JSON.parse(fs.readFileSync(HOOKS_JSON_PATH, 'utf8'));
    const hook = config['ponytail-before-edit'];
    expect(hook).toBeDefined();
    expect(hook.PreToolUse).toHaveLength(1);
    expect(hook.PostToolUse).toHaveLength(1);
    expect(hook.PreToolUse[0].hooks[0].command).toBe('node ./hooks/ponytail-gate.mjs');
    expect(hook.PostToolUse[0].hooks[0].command).toBe('node ./hooks/ponytail-gate.mjs');
    expect(fs.existsSync(HOOK_SCRIPT_PATH)).toBe(true);
  });

  it('denies first workspace code edit before ponytail is loaded', () => {
    const result = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'v1/default/session/abc',
      artifactDirectoryPath: artifactDir,
      cwd: REPO_ROOT,
      toolCall: {
        id: 't1',
        name: 'replace_file_content',
        args: { TargetFile: path.join(REPO_ROOT, 'lib', 'deck-engine.ts') },
      },
    });

    expect(result.decision).toBe('deny');
    expect(String(result.reason)).toContain('ponytail');
  });

  it('allows artifact writes before ponytail is loaded without blocking', () => {
    const result = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'v1/default/session/artifact-only',
      artifactDirectoryPath: artifactDir,
      cwd: REPO_ROOT,
      toolCall: {
        id: 't1',
        name: 'write_to_file',
        args: { TargetFile: path.join(artifactDir, 'plan.md') },
      },
    });

    expect(result).toEqual({ decision: 'allow' });
  });

  it('does not confuse sibling directories sharing the artifact directory prefix', () => {
    const result = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'v1/default/session/prefix-edge',
      artifactDirectoryPath: artifactDir,
      cwd: REPO_ROOT,
      toolCall: {
        id: 't1',
        name: 'write_to_file',
        args: { TargetFile: `${artifactDir}-other/code.ts` },
      },
    });

    expect(result.decision).toBe('deny');
  });

  it('unlocks edits for the same session after lookup_skill loads ponytail', () => {
    const sessionId = 'v1/default/session/lookup-single';

    const post = runHook({
      hookEventName: 'PostToolUse',
      conversationId: sessionId,
      artifactDirectoryPath: artifactDir,
      toolCall: {
        id: 't1',
        name: 'lookup_skill',
        args: { skill_name: 'ponytail' },
      },
    });
    expect(post).toEqual({});

    const pre = runHook({
      hookEventName: 'PreToolUse',
      conversationId: sessionId,
      artifactDirectoryPath: artifactDir,
      cwd: REPO_ROOT,
      toolCall: {
        id: 't2',
        name: 'replace_file_content',
        args: { TargetFile: path.join(REPO_ROOT, 'lib', 'deck-engine.ts') },
      },
    });
    expect(pre).toEqual({ decision: 'allow' });
  });

  it('unlocks edits after lookup_skills or view_file loads ponytail', () => {
    const batchSession = 'v1/default/session/lookup-batch';
    runHook({
      hookEventName: 'PostToolUse',
      conversationId: batchSession,
      artifactDirectoryPath: artifactDir,
      toolCall: {
        id: 't1',
        name: 'lookup_skills',
        args: { skill_names: ['caveman', 'ponytail'] },
      },
    });
    expect(
      runHook({
        hookEventName: 'PreToolUse',
        conversationId: batchSession,
        artifactDirectoryPath: artifactDir,
        cwd: REPO_ROOT,
        toolCall: {
          id: 't2',
          name: 'write_to_file',
          args: { TargetFile: path.join(REPO_ROOT, 'app', 'page.tsx') },
        },
      }),
    ).toEqual({ decision: 'allow' });

    const viewSession = 'v1/default/session/view-skill';
    runHook({
      hookEventName: 'PostToolUse',
      conversationId: viewSession,
      artifactDirectoryPath: artifactDir,
      toolCall: {
        id: 't3',
        name: 'view_file',
        args: { AbsolutePath: path.join(REPO_ROOT, '.agents', 'skills', 'ponytail', 'SKILL.md') },
      },
    });
    expect(
      runHook({
        hookEventName: 'PreToolUse',
        conversationId: viewSession,
        artifactDirectoryPath: artifactDir,
        cwd: REPO_ROOT,
        toolCall: {
          id: 't4',
          name: 'write_to_file',
          args: { TargetFile: path.join(REPO_ROOT, 'app', 'page.tsx') },
        },
      }),
    ).toEqual({ decision: 'allow' });
  });

  it('ignores failed skill lookups, other skills, and isolates sessions', () => {
    const sessionA = 'v1/default/session/a';
    const sessionB = 'v1/default/session/b';

    runHook({
      hookEventName: 'PostToolUse',
      conversationId: sessionA,
      artifactDirectoryPath: artifactDir,
      error: 'skill not found',
      toolCall: { id: 't1', name: 'lookup_skill', args: { skill_name: 'ponytail' } },
    });
    runHook({
      hookEventName: 'PostToolUse',
      conversationId: sessionA,
      artifactDirectoryPath: artifactDir,
      toolCall: { id: 't2', name: 'lookup_skill', args: { skill_name: 'caveman' } },
    });
    expect(
      runHook({
        hookEventName: 'PreToolUse',
        conversationId: sessionA,
        artifactDirectoryPath: artifactDir,
        cwd: REPO_ROOT,
        toolCall: {
          id: 't3',
          name: 'replace_file_content',
          args: { TargetFile: path.join(REPO_ROOT, 'app', 'page.tsx') },
        },
      }).decision,
    ).toBe('deny');

    runHook({
      hookEventName: 'PostToolUse',
      conversationId: sessionA,
      artifactDirectoryPath: artifactDir,
      toolCall: { id: 't4', name: 'lookup_skill', args: { skill_name: 'ponytail' } },
    });
    expect(
      runHook({
        hookEventName: 'PreToolUse',
        conversationId: sessionB,
        artifactDirectoryPath: artifactDir,
        cwd: REPO_ROOT,
        toolCall: {
          id: 't5',
          name: 'replace_file_content',
          args: { TargetFile: path.join(REPO_ROOT, 'app', 'page.tsx') },
        },
      }).decision,
    ).toBe('deny');
  });

  it('fails open on malformed stdin or missing conversationId', () => {
    expect(runHook('not-json')).toEqual({});
    expect(
      runHook({
        hookEventName: 'PreToolUse',
        toolCall: { id: 't1', name: 'write_to_file', args: {} },
      }),
    ).toEqual({ decision: 'allow' });
  });
});
