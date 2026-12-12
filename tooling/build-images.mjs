#!/usr/bin/env node
// Reproducible production image builds (DEP151/DEP154 automation).
//
// Builds all four application images tagged with the commit SHA, records
// digests in an image-manifest file, and supports linux/amd64 cross-builds
// from Apple Silicon. Never publishes — publishing requires explicit
// approval and a separate workflow.
//
// Usage:
//   node tooling/build-images.mjs                    # native arch, local load
//   node tooling/build-images.mjs --platform linux/amd64
//   node tooling/build-images.mjs --platform linux/amd64 --tag v0.1.0
//   node tooling/build-images.mjs --only api,storefront

import { execSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const get = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const PLATFORM = get('platform', process.platform === 'darwin' ? 'linux/arm64' : 'linux/amd64');
const EXTRA_TAG = get('tag', null);
const ONLY = get('only', null)?.split(',') ?? null;

const sha = execSync('git rev-parse --short=12 HEAD').toString().trim();
const dirty = execSync('git status --porcelain').toString().trim().length > 0;
if (dirty) {
  console.error(
    'WARNING: working tree is dirty — images will carry a commit SHA that does not describe their content',
  );
}

const IMAGES = [
  { name: 'api', dockerfile: 'apps/api/Dockerfile', image: 'spareparts-api' },
  { name: 'storefront', dockerfile: 'apps/storefront/Dockerfile', image: 'spareparts-storefront' },
  {
    name: 'merchant-dashboard',
    dockerfile: 'apps/merchant-dashboard/Dockerfile',
    image: 'spareparts-merchant-dashboard',
  },
  {
    name: 'platform-admin',
    dockerfile: 'apps/platform-admin/Dockerfile',
    image: 'spareparts-platform-admin',
  },
];

const manifest = {
  builtAt: new Date().toISOString(),
  commitSha: sha,
  dirtyWorkingTree: dirty,
  platform: PLATFORM,
  images: [],
};

const targets = ONLY ? IMAGES.filter((i) => ONLY.includes(i.name)) : IMAGES;
let failed = false;
for (const target of targets) {
  const shaTag = `${target.image}:${sha}`;
  const tags = ['-t', shaTag];
  if (EXTRA_TAG) tags.push('-t', `${target.image}:${EXTRA_TAG}`);
  console.log(`\n=== building ${shaTag} for ${PLATFORM} ===`);
  const buildArgs = [
    'buildx',
    'build',
    '--platform',
    PLATFORM,
    '-f',
    target.dockerfile,
    ...tags,
    '--load',
    '.',
  ];
  const result = spawn('docker', buildArgs, { stdio: 'inherit' });
  const code = await new Promise((resolve) => result.on('close', resolve));
  if (code !== 0) {
    console.error(`FAILED: ${target.image}`);
    failed = true;
    break;
  }
  // Record the digest of the loaded image.
  const digest = execSync(
    `docker inspect --format='{{index .RepoDigests 0}}{{.Id}}' ${shaTag} 2>/dev/null || docker inspect --format='{{.Id}}' ${shaTag}`,
  )
    .toString()
    .trim();
  const sizeMb = Math.round(
    Number(execSync(`docker inspect --format='{{.Size}}' ${shaTag}`).toString().trim()) /
      1024 /
      1024,
  );
  manifest.images.push({ name: target.image, shaTag, digest, sizeMb });
  console.log(`OK: ${shaTag} (${sizeMb} MB)`);
}

if (!failed) {
  const manifestPath = `image-manifest-${sha}.json`;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`\nmanifest written: ${manifestPath}`);
} else {
  process.exitCode = 1;
}
