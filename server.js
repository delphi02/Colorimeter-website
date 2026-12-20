// Run locally:  node server.js
// Online: set env var API_KEY (optional locally). PORT is set by the host.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY || "";   // empty = no key check
const TIMEOUT_MS = 20000;

const state = {
  calibrated: false,
  busy: null,        // "calibrate" | "measure" | null
  busySince: 0,
  pending: null,     // command waiting for the ESP32 to pick up
  latest: null,      // {r,g,b,time}
  lastPoll: 0,
  error: null,
};

const authOk = req => !API_KEY || req.headers["x-api-key"] === API_KEY;
const send = (res, code, obj) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
};
const readJson = (req, cb) => {
  let body = "";
  req.on("data", c => (body += c));
  req.on("end", () => { try { cb(JSON.parse(body || "{}")); } catch { cb(null); } });
};

http.createServer((req, res) => {
  const now = Date.now();

  // Browser: press a button
  if (req.method === "POST" && req.url === "/command") {
    return readJson(req, d => {
      if (!d || !["calibrate", "measure"].includes(d.cmd)) return send(res, 400, { error: "bad command" });
      if (state.busy) return send(res, 409, { error: "busy" });
      if (d.cmd === "measure" && !state.calibrated) return send(res, 400, { error: "calibrate first" });
      state.pending = d.cmd;
      state.busy = d.cmd;
      state.busySince = now;
      state.error = null;
      send(res, 200, { ok: true });
    });
  }

  // ESP32: ask for work
  if (req.method === "GET" && req.url === "/poll") {
    if (!authOk(req)) return send(res, 401, { error: "unauthorized" });
    state.lastPoll = now;
    const cmd = state.pending;
    state.pending = null;
    return send(res, 200, { cmd });
  }

  // ESP32: report result
  if (req.method === "POST" && req.url === "/data") {
    if (!authOk(req)) return send(res, 401, { error: "unauthorized" });
    return readJson(req, d => {
      if (!d) return send(res, 400, { error: "bad json" });
      if (d.type === "boot") {            // ESP32 restarted: calibration is lost
        state.calibrated = false; state.busy = null; state.pending = null;
      } else if (d.type === "calibrated") {
        state.calibrated = true; state.busy = null;
      } else if (d.type === "measurement") {
        state.latest = { r: d.r, g: d.g, b: d.b, time: now };
        state.busy = null;
      }
      send(res, 200, { ok: true });
    });
  }

  // Browser: current state
  if (req.url === "/state") {
    if (state.busy && now - state.busySince > TIMEOUT_MS) {
      state.busy = null; state.pending = null;
      state.error = "The ESP32 didn’t respond. Check that it’s powered and connected to WiFi.";
    }
    return send(res, 200, {
      calibrated: state.calibrated,
      busy: state.busy,
      latest: state.latest,
      online: now - state.lastPoll < 10000,
      error: state.error,
    });
  }

  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(fs.readFileSync(path.join(__dirname, "index.html")));
}).listen(PORT, () => console.log("Listening on port " + PORT));
