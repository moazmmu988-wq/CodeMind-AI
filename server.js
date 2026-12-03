// Entry point: `node server.js`
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`CodeMind AI needs Node.js >= 22.18 (found ${process.version}). In Termux run: pkg upgrade nodejs`);
  process.exit(1);
}
await import("./src/server/index.ts");
