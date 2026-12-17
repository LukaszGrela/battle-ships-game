import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import turboPlugin from "eslint-plugin-turbo";
import tseslint from "typescript-eslint";
import onlyWarn from "eslint-plugin-only-warn";

/**
 * Shared base ESLint configuration for the Battleship Game monorepo.
 * @type {import("eslint").Linter.Config[]}
 */
export const config = [
  js.configs.recommended,
  eslintConfigPrettier,
  ...tseslint.configs.recommended,
  {
    plugins: {
      turbo: turboPlugin,
      onlyWarn,
    },
    rules: {
      "turbo/no-undeclared-env-vars": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }
      ],
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/naming-convention": [
        "warn",
        // Interfaces start with "I", e.g. IGameState
        {
          selector: "interface",
          format: ["PascalCase"],
          prefix: ["I"],
        },
        // Enums start with "E", e.g. EShipType
        {
          selector: "enum",
          format: ["PascalCase"],
          prefix: ["E"],
        },
        // Type aliases start with "T", e.g. TCoordinates
        {
          selector: "typeAlias",
          format: ["PascalCase"],
          prefix: ["T"],
        },
      ],
    },
  },
  {
    ignores: ["dist/**", "build/**", ".turbo/**", "node_modules/**"],
  },
];
