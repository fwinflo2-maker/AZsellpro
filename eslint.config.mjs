import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Boîtes système interdites : elles bloquent la saisie dans l'application de bureau (src/lib/dialogs.ts).
  { files: ["src/**/*.{ts,tsx}"], rules: { "no-alert": "error" } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Artefacts locaux non versionnés (build desktop, archives de déploiement) :
    "electron/**",
    "dist-desktop/**",
    "*.zip",
  ]),
]);

export default eslintConfig;
