import assert from "node:assert/strict";
import test from "node:test";
import {verifyLandingRelease} from "./verify-landing.mjs";

const site = "https://landing.example";
const release = {
  id: "8765-1",
  version: "0.6.6",
  files: ["macOS-arm64.zip", "macOS-x64.zip", "Windows-x64-Setup.exe"].map((target, index) => ({
    target, size: index + 100, sha256: String(index).repeat(64),
  })),
};

function landing({publishedId = release.id, missingFile, missingLink} = {}) {
  const files = release.files.map(file => {
    const filename = `decapm-${release.version}-${file.target}`;
    return {...file, file: filename, available: true, url: `./installers/${filename}?release=${publishedId}`};
  });

  return async (url, {method}) => {
    if (url.pathname === "/releases.json") return Response.json({version: release.version, channel: "candidate", files});
    if (url.pathname === "/download") {
      const links = files.filter(file => file.target !== missingLink);
      return new Response(links.map(file => `<a href="${file.url}">Download</a>`).join(""));
    }
    assert.equal(method, "HEAD");
    const file = files.find(file => new URL(file.url, site).href === url.href);
    if (!file || file.target === missingFile) return new Response(null, {status: 404});
    return new Response(null, {headers: {"Content-Length": String(file.size), "Content-Disposition": `attachment; filename="${file.file}"`}});
  };
}

test("accepts the current release when all three Landing links serve their installer", async () => {
  await verifyLandingRelease(site, release, landing());
});

test("rejects links to a previous run of the same app version", async () => {
  await assert.rejects(verifyLandingRelease(site, release, landing({publishedId: "8764-1"})), /expected .* from run 8765-1/);
});

test("rejects a listed installer if the download endpoint returns 404", async () => {
  await assert.rejects(verifyLandingRelease(site, release, landing({missingFile: "macOS-x64.zip"})), /macOS-x64\.zip.*HTTP 404/);
});

test("rejects a release when one of the download buttons is missing", async () => {
  await assert.rejects(verifyLandingRelease(site, release, landing({missingLink: "macOS-arm64.zip"})), /expected .*macOS-arm64\.zip/);
});
