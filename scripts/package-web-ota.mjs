#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'android', 'build', 'web');
const outDir = path.join(rootDir, 'android', 'build');
const manifestXmlPath = path.join(rootDir, 'android', 'AndroidManifest.xml');
const compatJsonPath = path.join(rootDir, 'android', 'ota-compat.json');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = 'true';
    }
  }
  return args;
}

function readAndroidManifestVersion() {
  const xml = fs.readFileSync(manifestXmlPath, 'utf8');
  const nameMatch = xml.match(/android:versionName="([^"]+)"/);
  const codeMatch = xml.match(/android:versionCode="([0-9]+)"/);
  if (!nameMatch || !codeMatch) {
    throw new Error('Failed to parse versionName/versionCode from android/AndroidManifest.xml');
  }
  return {
    versionName: nameMatch[1],
    versionCode: Number.parseInt(codeMatch[1], 10),
  };
}

function readCompatContract(defaultCode) {
  if (!fs.existsSync(compatJsonPath)) {
    return { minNativeVersionCode: defaultCode, minNativeApiLevel: 1 };
  }
  const raw = JSON.parse(fs.readFileSync(compatJsonPath, 'utf8'));
  return {
    minNativeVersionCode: Math.max(1, Number(raw.minNativeVersionCode) || defaultCode),
    minNativeApiLevel: Math.max(1, Number(raw.minNativeApiLevel) || 1),
  };
}

function collectOtaFiles(dir) {
  const indexHtml = path.join(dir, 'index.html');
  const assetsDir = path.join(dir, 'assets');
  if (!fs.existsSync(indexHtml) || !fs.existsSync(assetsDir)) {
    throw new Error(`Missing built web assets in ${dir}. Run "npm run build:android-web" first.`);
  }
  const files = ['index.html'];
  const entries = fs.readdirSync(assetsDir).sort();
  for (const name of entries) {
    // Only bundle lightweight JS/CSS code; large fonts (.woff/.woff2/.otf) and poetry JSON stay in APK
    if (/^[A-Za-z0-9_.-]+\.(js|css)$/.test(name)) {
      files.push(`assets/${name}`);
    }
  }
  if (files.length < 2) {
    throw new Error('No JS/CSS assets found to include in web-bundle.zip');
  }
  return files;
}

function buildZip(baseDir, relFiles, outZipPath) {
  const py = `
import os, sys, zipfile
base = sys.argv[1]
out_zip = sys.argv[2]
files = sys.argv[3:]
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for rel in files:
        full = os.path.join(base, rel)
        info = zipfile.ZipInfo(rel, date_time=(2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        with open(full, 'rb') as f:
            zf.writestr(info, f.read())
`;
  execFileSync('python3', ['-c', py, baseDir, outZipPath, ...relFiles], { stdio: 'inherit' });
}

const args = parseArgs(process.argv.slice(2));
const nativeMeta = readAndroidManifestVersion();
const compat = readCompatContract(nativeMeta.versionCode);

const repo = args.repo || 'Link8664/shiguang-album';
const bundleVersion = (args.version || nativeMeta.versionName).replace(/^v/, '').replace(/^ota-/, '');
const bundleBuild = Number.parseInt(args.build || String(nativeMeta.versionCode), 10);
const tag = args.tag || `v${bundleVersion}`;
const apkTag = args['apk-tag'] || `v${nativeMeta.versionName}`;
const notes = (args.notes || '').trim();

const files = collectOtaFiles(webDir);
fs.mkdirSync(outDir, { recursive: true });
const zipPath = path.join(outDir, 'web-bundle.zip');
const manifestPath = path.join(outDir, 'ota-manifest.json');

buildZip(webDir, files, zipPath);
const zipBuffer = fs.readFileSync(zipPath);
const sha256 = createHash('sha256').update(zipBuffer).digest('hex');

const manifest = {
  schemaVersion: 1,
  bundleVersion,
  bundleBuild,
  minNativeVersionCode: compat.minNativeVersionCode,
  minNativeApiLevel: compat.minNativeApiLevel,
  publishedAt: new Date().toISOString(),
  notes,
  bundle: {
    filename: 'web-bundle.zip',
    url: `https://github.com/${repo}/releases/download/${tag}/web-bundle.zip`,
    sha256,
    size: zipBuffer.length,
    files,
  },
  apk: {
    versionName: nativeMeta.versionName,
    versionCode: nativeMeta.versionCode,
    url: `https://github.com/${repo}/releases/download/${apkTag}/Shiguang-${nativeMeta.versionName}-signed.apk`,
    releaseUrl: `https://github.com/${repo}/releases/tag/${apkTag}`,
  },
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(
  `Web OTA 打包完成: ${path.relative(rootDir, zipPath)} (${(zipBuffer.length / 1024).toFixed(1)} KB, ${files.length} 个文件, sha256=${sha256.slice(0, 12)}…, minNative=${compat.minNativeVersionCode})`
);
