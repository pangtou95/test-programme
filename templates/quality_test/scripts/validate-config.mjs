import { readConfig } from "./config.mjs";

try {
  const config = await readConfig();
  const enabled = [
    ["Web/browser", config.web.enabled],
    ["API contract", config.api.enabled],
    ["App adapters", config.app.enabled],
    ["HTTP load", config.load.enabled],
  ];
  console.log("[quality-test] Configuration is valid.");
  for (const [name, isEnabled] of enabled) {
    console.log(`- ${name}: ${isEnabled ? "enabled" : "disabled"}`);
  }
} catch (error) {
  console.error(`[quality-test] ${error.message}`);
  process.exit(1);
}
