import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    api: { type: "string" },
    dashboard: { type: "string" },
  },
});

if (!values.api || !values.dashboard) {
  throw new Error("Usage: instant:self-host:smoke --api URL --dashboard URL");
}

async function expectOk(name, url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${name} returned ${response.status}.`);
  console.log(`${name}: ${response.status}`);
}

function websocketProbe(url) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("WebSocket timed out.")),
      10_000,
    );
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => {
      clearTimeout(timeout);
      socket.close();
      resolve();
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("WebSocket connection failed."));
    });
  });
}

const api = values.api.replace(/\/$/, "");
const dashboard = values.dashboard.replace(/\/$/, "");
await expectOk("API health", `${api}/health/system`);
await expectOk("Dashboard", dashboard);
const websocketURL = `${api.replace(/^http/, "ws")}/runtime/session`;
await websocketProbe(websocketURL);
console.log("WebSocket: connected");
