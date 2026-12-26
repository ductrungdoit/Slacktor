import fs from "node:fs"
import path from "node:path"

import type { ManifestV3Export } from "@crxjs/vite-plugin"
import { describe, expect, it } from "vitest"

import pkg from "../../../package.json"
import manifestExport from "../src/manifest"

type ManifestObject = Exclude<Awaited<ManifestV3Export>, (...args: never[]) => unknown>

async function resolveManifest(): Promise<ManifestObject> {
  if (typeof manifestExport === "function") {
    return (await manifestExport({ mode: "production", command: "build" })) as ManifestObject
  }
  return await manifestExport
}

describe("manifest", () => {
  it("matches the root package.json version and uses Manifest V3", async () => {
    const manifest = await resolveManifest()
    expect(manifest.manifest_version).toBe(3)
    expect(manifest.name).toBe("Slacktor")
    expect(manifest.version).toBe(pkg.version)
  })

  it("keeps permissions minimal and restricts host permissions to Slack Web", async () => {
    const manifest = await resolveManifest()
    expect(manifest.permissions).toEqual(["storage", "clipboardRead", "clipboardWrite"])
    expect(manifest.host_permissions).toEqual(["https://app.slack.com/*"])
    expect(manifest.optional_host_permissions).toEqual([
      "https://*/*",
      "http://localhost/*",
      "http://127.0.0.1/*",
    ])
  })

  it("points background, content script, and popup entrypoints to existing source files", async () => {
    const manifest = await resolveManifest()
    const extensionRoot = path.resolve(import.meta.dirname, "..")
    const serviceWorker =
      manifest.background && "service_worker" in manifest.background
        ? manifest.background.service_worker
        : undefined
    const entrypoints = [
      serviceWorker,
      ...(manifest.content_scripts?.flatMap((script) => script.js ?? []) ?? []),
      manifest.action?.default_popup,
    ]
    expect(entrypoints.length).toBeGreaterThanOrEqual(3)
    for (const entry of entrypoints) {
      expect(entry).toBeTruthy()
      expect(fs.existsSync(path.join(extensionRoot, entry!))).toBe(true)
    }
  })
})
