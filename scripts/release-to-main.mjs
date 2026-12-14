// scripts/release-to-main.mjs
// Automated Production Release Script for Golden Grace Legacy & Honey
// Synchronizes dev (or development) -> preview -> main, runs quality gates, creates annotated tags, and pushes to origin.

import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';

function run(command, options = {}) {
  console.log(`\n> ${command}`);
  const env = {
    ...process.env,
    NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=4096',
  };
  return execSync(command, { stdio: 'inherit', env, ...options });
}

function runSilent(command) {
  try {
    return execSync(command, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function gitRun(args) {
  console.log(`\n> git ${args.join(' ')}`);
  return execFileSync('git', args, { stdio: 'inherit' });
}

function resolveDevBranch() {
  const localBranches = new Set(
    runSilent('git for-each-ref --format="%(refname:short)" refs/heads')
      .split(/\r?\n/)
      .filter(Boolean)
  );
  if (localBranches.has('dev')) return 'dev';
  const hasOriginDev = Boolean(runSilent('git show-ref --verify refs/remotes/origin/dev'));
  if (hasOriginDev) return 'dev';
  if (localBranches.has('development')) return 'development';
  return 'dev';
}

function checkRemoteDrift(branches) {
  const driftIssues = [];
  for (const branch of branches) {
    const remoteExists = runSilent(`git show-ref --verify refs/remotes/origin/${branch}`);
    if (!remoteExists) continue;
    const behindRaw = runSilent(`git rev-list --count ${branch}..origin/${branch}`);
    const behind = Number.parseInt(behindRaw || '0', 10);
    if (behind > 0) {
      driftIssues.push(
        `Local branch "${branch}" is behind "origin/${branch}" by ${behind} commit(s). Pull/sync before releasing.`
      );
    }
  }
  return driftIssues;
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  console.log(
    isDryRun
      ? '--- Golden Grace Production Release Engine (DRY-RUN) ---'
      : '--- Golden Grace Production Release Engine ---'
  );

  // 1. Read package.json version
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const version = pkg.version;
  const tag = `v${version}`;
  const devBranch = resolveDevBranch();
  const startBranch = runSilent('git rev-parse --abbrev-ref HEAD') || devBranch;
  console.log(`Targeting Release Version: ${version} (${tag})`);
  console.log(`Source trunk: ${devBranch} -> preview -> main`);

  // 2. Verify git status is clean
  const status = runSilent('git status --porcelain');
  if (status) {
    console.error(
      '\n[ERROR] Working tree is not clean. Commit or stash your changes before releasing.'
    );
    process.exit(1);
  }

  // 3. Verify CHANGELOG.md contains release notes for this version
  const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
  if (!changelog.includes(`## [${version}]`)) {
    console.error(`\n[ERROR] CHANGELOG.md does not contain an entry for version [${version}].`);
    process.exit(1);
  }

  // 4. Verify local branches are not behind origin
  runSilent('git fetch --all --prune');
  const driftIssues = checkRemoteDrift([devBranch, 'preview', 'main']);
  if (driftIssues.length > 0) {
    driftIssues.forEach((msg) => console.error(`\n[ERROR] ${msg}`));
    process.exit(1);
  }

  const plannedCommands = [
    'npm run validate',
    'git checkout preview',
    `git merge ${devBranch} --ff-only`,
    'git push origin preview',
    'git checkout main',
    'git merge preview --ff-only',
    `git tag -a ${tag} -m "Release ${tag}: Official Storefront & Provenance Engine" (if absent)`,
    'git push origin main',
    `git push origin ${tag}`,
    `git checkout ${startBranch}`,
  ];

  if (isDryRun) {
    console.log('\n[DRY-RUN] Preflight passed. Planned commands:');
    plannedCommands.forEach((cmd) => console.log(`  - ${cmd}`));
    return;
  }

  // 5. Run full validation gate & fast-forward promote branches
  console.log('\n--- Running Complete Pre-Deployment Quality Gates ---');
  run('npm run validate');

  try {
    console.log('\n--- Promoting to preview branch ---');
    gitRun(['checkout', 'preview']);
    gitRun(['merge', devBranch, '--ff-only']);
    gitRun(['push', 'origin', 'preview']);

    console.log('\n--- Promoting to main branch ---');
    gitRun(['checkout', 'main']);
    gitRun(['merge', 'preview', '--ff-only']);

    // 6. Create annotated git tag if not already existing
    const existingTag = runSilent(`git tag -l ${tag}`);
    if (!existingTag) {
      console.log(`\n--- Creating Annotated Git Tag: ${tag} ---`);
      gitRun([
        'tag',
        '-a',
        tag,
        '-m',
        `Release ${tag}: Official Storefront & Provenance Engine`,
      ]);
    } else {
      console.log(`\nTag ${tag} already exists locally.`);
    }

    // 7. Push main and tags to origin
    console.log('\n--- Pushing main and tags to origin ---');
    gitRun(['push', 'origin', 'main']);
    gitRun(['push', 'origin', tag]);
  } finally {
    if (startBranch && startBranch !== 'HEAD') {
      runSilent(`git checkout ${startBranch}`);
    }
  }

  console.log(`\n[SUCCESS] Production deployment to origin/main complete!`);
  console.log(`Tag ${tag} pushed to origin.`);
}

main().catch((err) => {
  console.error('\n[RELEASE FAILURE]', err.message);
  process.exit(1);
});
