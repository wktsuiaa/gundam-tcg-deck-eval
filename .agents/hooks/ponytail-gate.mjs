import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// shortcut: gates file-edit tools only (not shell file writes via run_command); extend if shell edits become a bypass.

const DENY_REASON =
  'Load the `ponytail` skill before modifying code: call `lookup_skill` with `skill_name: "ponytail"`, then retry this edit.';

function readStdin() {
  return fs.readFileSync(0, 'utf8');
}

function markerPath(payload) {
  const baseDir = payload.artifactDirectoryPath
    ? path.join(payload.artifactDirectoryPath, 'scratch')
    : path.join(os.tmpdir(), 'antigravity-ponytail-gate');
  const sessionHash = crypto
    .createHash('sha256')
    .update(String(payload.conversationId))
    .digest('hex')
    .slice(0, 16);
  return path.join(baseDir, `ponytail-loaded-${sessionHash}.flag`);
}

function loadsPonytail(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return false;
  const name = String(toolCall.name ?? '').toLowerCase();
  const args = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};

  if (name === 'lookup_skill') {
    const skillName = args.skill_name ?? args.skillName;
    return skillName === 'ponytail';
  }
  if (name === 'lookup_skills') {
    const skillNames = args.skill_names ?? args.skillNames;
    return Array.isArray(skillNames) && skillNames.includes('ponytail');
  }
  if (name === 'view_file') {
    const filePath = args.AbsolutePath ?? args.absolutePath ?? args.absolute_path ?? args.path;
    if (typeof filePath !== 'string') return false;
    const normalized = filePath.replace(/\\/g, '/');
    return (
      normalized.endsWith('/skills/ponytail/SKILL.md') ||
      normalized === 'skills/ponytail/SKILL.md'
    );
  }
  return false;
}

function isArtifactWrite(payload) {
  const args =
    payload.toolCall && typeof payload.toolCall.args === 'object' && payload.toolCall.args
      ? payload.toolCall.args
      : {};
  if (args.ArtifactMetadata || args.artifactMetadata) return true;

  const targetFile =
    args.TargetFile ?? args.targetFile ?? args.target_file ?? args.file_path ?? args.path;
  if (typeof targetFile !== 'string' || !targetFile || !payload.artifactDirectoryPath) {
    return false;
  }

  const resolvedArtifactDir = path.resolve(payload.artifactDirectoryPath);
  const resolvedTarget = path.resolve(payload.cwd || process.cwd(), targetFile);
  const rel = path.relative(resolvedArtifactDir, resolvedTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function main() {
  let payload;
  try {
    payload = JSON.parse(readStdin());
  } catch {
    emit({});
    return;
  }

  if (!payload || typeof payload !== 'object' || !payload.conversationId) {
    emit(payload?.hookEventName === 'PreToolUse' ? { decision: 'allow' } : {});
    return;
  }

  const event = payload.hookEventName;

  if (event === 'PostToolUse') {
    if (!payload.error && loadsPonytail(payload.toolCall)) {
      const flag = markerPath(payload);
      fs.mkdirSync(path.dirname(flag), { recursive: true });
      fs.writeFileSync(flag, `${new Date().toISOString()}\n`, 'utf8');
    }
    emit({});
    return;
  }

  if (event === 'PreToolUse') {
    if (isArtifactWrite(payload) || fs.existsSync(markerPath(payload))) {
      emit({ decision: 'allow' });
      return;
    }
    emit({ decision: 'deny', reason: DENY_REASON });
    return;
  }

  emit({});
}

main();
