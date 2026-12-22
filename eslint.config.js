import js from "@eslint/js";
import hooks from "eslint-plugin-react-hooks";
import { defineConfig } from "eslint/config";
import ts from "typescript-eslint";

export default defineConfig(
  { ignores: ["dist", "coverage"] },
  js.configs.recommended,
  ts.configs.strict,
  { files: ["web/**"], ...hooks.configs.flat.recommended },
  {
    // The compiler checks indexes (noUncheckedIndexedAccess); "!" marks the few places where the value is known to exist.
    rules: { "@typescript-eslint/no-non-null-assertion": "off", "@typescript-eslint/no-invalid-void-type": "off" },
  },
);
