import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      "coverage/**",
      ".data/**",
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    files: ["src/worker/**/*.ts", "src/lib/**/*.ts"],
    rules: {
      // Baileys auth helpers (`useMultiFileAuthState`, `useHybridAuthState`) are Node functions, not React hooks
      "react-hooks/rules-of-hooks": "off",
    },
  },
];

export default eslintConfig;
