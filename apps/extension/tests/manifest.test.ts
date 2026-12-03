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

  it("configures expected background, content script, and popup entrypoints", async () => {
    const manifest = await resolveManifest()
    expect(manifest.background).toEqual({
      service_worker: "src/background/service-worker.ts",
      type: "module",
    })
    expect(manifest.content_scripts).toEqual([
      {
        matches: ["https://app.slack.com/*"],
        js: ["src/content/content-script.ts"],
        run_at: "document_idle",
      },
    ])
    expect(manifest.action?.default_popup).toBe("src/popup/popup.html")
  })
})
