import { existsSync } from "node:fs"
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { crx } from "@crxjs/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

import manifest from "./src/manifest"

const siteOutDir = path.resolve(__dirname, "../../dist/site")
const extensionOutDir = path.resolve(__dirname, "../../dist/extension")
const hasLocalSiteBuild =
  process.env.SLACKTOR_RELEASE !== "1" && existsSync(path.join(siteOutDir, "index.html"))

function embedLocalSitePlugin(): Plugin {
  return {
    name: "slacktor-embed-local-site",
    apply: "build",
    closeBundle: {
      order: "post",
      sequential: true,
      async handler() {
        const extensionSiteDir = path.join(extensionOutDir, "site")
        if (
          process.env.SLACKTOR_RELEASE === "1" ||
          !existsSync(path.join(siteOutDir, "index.html"))
        ) {
          await rm(extensionSiteDir, { recursive: true, force: true })
          return
        }

        await rm(extensionSiteDir, { recursive: true, force: true })
        await mkdir(extensionSiteDir, { recursive: true })

        const siteAssetsDir = path.join(siteOutDir, "assets")
        if (existsSync(siteAssetsDir)) {
          const assetsOutDir = path.join(extensionSiteDir, "assets")
          await mkdir(assetsOutDir, { recursive: true })
          await cp(siteAssetsDir, assetsOutDir, { recursive: true })

          for (const assetName of await readdir(assetsOutDir)) {
            if (!assetName.endsWith(".css")) continue
            const cssPath = path.join(assetsOutDir, assetName)
            const cssContent = await readFile(cssPath, "utf8")
            await writeFile(
              cssPath,
              cssContent.replaceAll("url(/Slacktor/assets/", "url(/site/assets/"),
            )
          }
        }

        for (const entryName of await readdir(siteOutDir)) {
          if (!entryName.endsWith(".html")) continue
          const html = await readFile(path.join(siteOutDir, entryName), "utf8")
          const localHtml = html
            .replaceAll('href="/Slacktor/"', 'href="/site/index.html"')
            .replaceAll('href="/Slacktor/icons/', 'href="/icons/')
            .replaceAll('src="/Slacktor/icons/', 'src="/icons/')
            .replaceAll('href="/Slacktor/', 'href="/site/')
            .replaceAll('src="/Slacktor/', 'src="/site/')
          await writeFile(path.join(extensionSiteDir, entryName), localHtml)
        }
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), crx({ manifest }), embedLocalSitePlugin()],
  publicDir: path.resolve(__dirname, "../../public"),
  server: {
    port: 5174,
    fs: {
      allow: [path.resolve(__dirname, "../..")],
    },
  },
  resolve: {
    alias: {
      "@/components/ui": path.resolve(__dirname, "../../packages/ui/src/components/ui"),
      "@": path.resolve(__dirname, "src/popup"),
      "@slacktor/ui": path.resolve(__dirname, "../../packages/ui/src"),
    },
  },
  define: {
    __SLACKTOR_LOCAL_SITE__: JSON.stringify(hasLocalSiteBuild),
  },
  build: {
    outDir: extensionOutDir,
    emptyOutDir: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        if (warning.code === "INVALID_ANNOTATION") return
        defaultHandler(warning)
      },
    },
  },
})
