// ESLint (npm run lint) : règles recommandées JavaScript + TypeScript.
// Les règles « bruyantes » sont en avertissement : elles signalent sans bloquer le build.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "release/",
      "release-test/",
      "node_modules/",
      "push-gateway/node_modules/",
      "android/",
      "ios/",
      "native/",
      "freepbx/",
      "asterisk-test/",
      "certs/",
      "public/",
      "Claude outputs/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // App (navigateur, Capacitor, fenêtre Electron)
  { files: ["src/**/*.ts"], languageOptions: { globals: globals.browser } },

  // Electron et outils de test SIP : CommonJS sous Node
  {
    files: ["electron/**/*.cjs", "tests/**/*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },

  // Passerelle push, scripts et fichiers de configuration : Node (modules ES)
  {
    files: ["push-gateway/**/*.js", "scripts/**/*.mjs", "*.config.{js,ts}", "vite.config.ts"],
    languageOptions: { globals: globals.node },
  },

  {
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" },
      ],
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
);
