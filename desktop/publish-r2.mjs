import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {waitForLandingRelease} from "./verify-landing.mjs";

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const bucket = process.env.R2_INSTALLERS_BUCKET;
const releaseId = `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`;
const commit = process.env.GITHUB_SHA;
const repository = process.env.GITHUB_REPOSITORY;
const githubToken = process.env.GITHUB_TOKEN;
const landingUrl = process.env.LANDING_URL;
if (!/^[a-f0-9]{32}$/.test(account ?? "") || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? "")) {
  throw new Error("Set CLOUDFLARE_ACCOUNT_ID and R2_INSTALLERS_BUCKET for the desktop release.");
}
if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
  throw new Error("Set the bucket-scoped R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY GitHub secrets.");
}
if (!/^\d{1,20}-\d{1,5}$/.test(releaseId) || !/^[a-f0-9]{40}$/.test(commit ?? "") ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !githubToken) {
  throw new Error("A GitHub Actions run with read access to its repository is required.");
}

const dir = fileURLToPath(new URL("./dist/", import.meta.url));
const {version, files} = JSON.parse(await readFile(new URL("./releases.json", import.meta.url), "utf8"));
const targets = ["macOS-arm64.zip", "macOS-x64.zip", "Windows-x64-Setup.exe"];
if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) || !Array.isArray(files) || files.length !== targets.length ||
    targets.some(target => files.filter(file => file.target === target).length !== 1) ||
    files.some(({size, sha256}) => !Number.isSafeInteger(size) || size <= 0 || !/^[a-f0-9]{64}$/.test(sha256))) {
  throw new Error("The release manifest must contain one verified file for each desktop platform.");
}

async function matchesManifest(path, {size, sha256}) {
  const info = await stat(path);
  if (!info.isFile() || info.size !== size) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex") === sha256;
}

async function isCurrentMain() {
  const response = await fetch(`${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/${repository}/git/ref/heads/main`, {
    headers: {Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json"},
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Checking the GitHub main branch failed with HTTP ${response.status}.`);
  return (await response.json()).object?.sha === commit;
}

const endpoint = `https://${account}.r2.cloudflarestorage.com`;
function r2(operation, key, ...args) {
  execFileSync("aws", ["--endpoint-url", endpoint, "--no-cli-pager", "s3api", operation, "--bucket", bucket, "--key", key, ...args], {
    stdio: ["ignore", "ignore", "inherit"],
    timeout: 180000,
  });
}

const temp = await mkdtemp(join(tmpdir(), "decamp-r2-"));
try {
  if (await isCurrentMain()) {
    for (const file of files) {
      const filename = `decapm-${version}-${file.target}`;
      const local = join(dir, filename);
      const key = `releases/${file.sha256}/${filename}`;
      if (!(await matchesManifest(local, file))) throw new Error(`Local checksum mismatch for ${filename}.`);
      const contentType = filename.endsWith(".zip") ? "application/zip" : "application/octet-stream";
      r2("put-object", key, "--body", local, "--content-type", contentType);
      const downloaded = join(temp, filename);
      r2("get-object", key, downloaded);
      if (!(await matchesManifest(downloaded, file))) throw new Error(`R2 checksum mismatch for ${filename}.`);
      console.log(`Verified R2 upload of ${filename}.`);
    }
    const release = {id: releaseId, version, channel: "candidate", commit, files};
    const manifestPath = join(temp, "release.json");
    await writeFile(manifestPath, JSON.stringify(release) + "\n");
    r2("put-object", `releases/manifests/${releaseId}.json`, "--body", manifestPath, "--content-type", "application/json");
    if (await isCurrentMain()) {
      r2("put-object", "releases/current.json", "--body", manifestPath, "--content-type", "application/json");
      console.log(`Published desktop candidate ${version} from ${commit}.`);
      if (landingUrl) {
        await waitForLandingRelease(landingUrl, release);
        console.log(`Verified all three download links and installer responses at ${landingUrl}.`);
      }
    } else {
      console.log("A newer main commit exists. The active release stayed on its previous version.");
    }
  } else {
    console.log("A newer main commit exists. Skipped release publication.");
  }
} finally {
  await rm(temp, {recursive: true, force: true});
}
