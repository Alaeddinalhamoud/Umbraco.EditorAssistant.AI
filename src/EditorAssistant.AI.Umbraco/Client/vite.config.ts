import { defineConfig, type Plugin } from "vite";
import MagicString from "magic-string";
import { readFileSync } from "node:fs";

// Keep the backoffice footer in sync with the NuGet package metadata.
const project = readFileSync(new URL("../EditorAssistant.AI.Umbraco.csproj", import.meta.url), "utf8");
const packageVersion = project.match(/<Version>([^<]+)<\/Version>/)?.[1];
const repositoryUrl = project.match(/<RepositoryUrl>([^<]+)<\/RepositoryUrl>/)?.[1];
if (!packageVersion || !repositoryUrl) throw new Error("Package version and repository URL are required.");

const assetBase = "/App_Plugins/EditorAssistantAIUmbraco/";

// Rollup always emits relative chunk imports. Make them package-absolute so they still
// resolve when the entry script is bundled, proxied or served from another path.
function packageAbsoluteChunkImports(): Plugin {
  return {
    name: "package-absolute-chunk-imports",
    apply: "build",
    enforce: "post",
    renderChunk(code) {
      const imports = /(from\s*["']|import\s*\(\s*["'])\.\/assets\//g;
      const magic = new MagicString(code);
      let match: RegExpExecArray | null;

      while ((match = imports.exec(code)) !== null) {
        const start = match.index + match[1].length;
        magic.overwrite(start, start + "./assets/".length, `${assetBase}assets/`);
      }

      if (!magic.hasChanged()) return null;

      return {
        code: magic.toString(),
        map: magic.generateMap({ hires: "boundary" }),
      };
    },
  };
}

export default defineConfig({
  base: assetBase,
  plugins: [packageAbsoluteChunkImports()],
  define: {
    __EDITOR_ASSISTANT_VERSION__: JSON.stringify(packageVersion),
    __EDITOR_ASSISTANT_REPOSITORY_URL__: JSON.stringify(repositoryUrl),
  },
  build: {
    outDir: "../wwwroot/App_Plugins/EditorAssistantAIUmbraco", // your web component will be saved in this location
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        "editor-assistant-ai-umbraco": "src/bundle.manifests.ts",
        "editor-assistant-frontend": "src/frontend.ts",
      },
      preserveEntrySignatures: "strict",
      output: { format: "es", entryFileNames: "[name].js" },
      external: [/^@umbraco/],
    },
  },
});
