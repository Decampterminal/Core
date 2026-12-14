import {setTimeout as delay} from "node:timers/promises";

export async function verifyLandingRelease(site, {id, version, files}, request = fetch) {
  const base = new URL(site);
  base.pathname = base.pathname.replace(/\/?$/, "/");
  const headers = {"Cache-Control": "no-cache"};
  const read = (path, method = "GET") => request(new URL(path, base), {
    method, headers, redirect: "error", signal: AbortSignal.timeout(10000),
  });

  const [manifestResponse, pageResponse] = await Promise.all([read("releases.json"), read("download")]);
  if (!manifestResponse.ok || !pageResponse.ok) {
    throw new Error(`Landing release manifest and page returned HTTP ${manifestResponse.status} and ${pageResponse.status}.`);
  }
  const [manifest, page] = await Promise.all([manifestResponse.json(), pageResponse.text()]);
  if (manifest?.version !== version || manifest.channel !== "candidate" ||
      !Array.isArray(manifest.files) || manifest.files.length !== files.length) {
    throw new Error(`Landing is not serving all three installers for candidate ${version}.`);
  }

  await Promise.all(files.map(async ({target, sha256, size}) => {
    const filename = `decapm-${version}-${target}`;
    const href = `./installers/${filename}?release=${id}`;
    const listed = manifest.files.find(file => file?.target === target);
    if (listed?.file !== filename || listed.sha256 !== sha256 || listed.size !== size ||
        listed.url !== href || listed.available !== true || !page.includes(`href="${href}"`)) {
      throw new Error(`Landing does not link to the expected ${filename} from run ${id}.`);
    }
    const response = await read(href, "HEAD");
    if (!response.ok || response.headers.get("Content-Length") !== String(size) ||
        response.headers.get("Content-Disposition") !== `attachment; filename="${filename}"`) {
      throw new Error(`Landing could not serve ${filename} with the expected size (HTTP ${response.status}).`);
    }
  }));
}

export async function waitForLandingRelease(site, release) {
  for (let attempt = 1; ; attempt++) {
    try {
      await verifyLandingRelease(site, release);
      return;
    } catch (error) {
      if (attempt === 6) throw error;
      console.log(`Waiting for Landing (${attempt}/6): ${error.message}`);
      await delay(5000);
    }
  }
}
