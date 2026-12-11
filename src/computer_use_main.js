'use strict';

const { app } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const RUNTIME_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'computer-use');
const STATE_FILE = path.join(RUNTIME_DIR, 'worker.json');
const WORKER_DST = path.join(RUNTIME_DIR, 'computer_use_worker.ps1');
const MCP_DST = path.join(RUNTIME_DIR, 'computer_use_mcp.js');

let workerChild = null;

function atomicWriteJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function syncRuntimeFiles() {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  const pairs = [
    [path.join(__dirname, 'computer_use_worker.ps1'), WORKER_DST],
    [path.join(__dirname, 'computer_use_mcp.js'), MCP_DST],
  ];
  for (const [src, dst] of pairs) {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
    }
  }
}

function registerMcpInFile(cfgPath) {
  let parsed = {};
  if (fs.existsSync(cfgPath)) {
    try {
      parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
    } catch {
      return; // 기존 JSON이 손상돼 있으면 건드리지 않음
    }
  }
  if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object') {
    parsed.mcpServers = {};
  }
  const desired = {
    command: 'node',
    args: [MCP_DST],
  };
  const prev = parsed.mcpServers['antigravity-computer-use'];
  if (prev && prev.command === desired.command && Array.isArray(prev.args) && prev.args[0] === desired.args[0]) {
    return;
  }
  parsed.mcpServers['antigravity-computer-use'] = desired;
  atomicWriteJson(cfgPath, parsed);
}

function ensureMcpConfigRegistered() {
  const configPrimary = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const configAlt = path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
  try { registerMcpInFile(configPrimary); } catch {}
  if (fs.existsSync(configAlt)) {
    try { registerMcpInFile(configAlt); } catch {}
  }
}

function checkExistingWorkerAlive() {
  return new Promise(resolve => {
    try {
      if (!fs.existsSync(STATE_FILE)) return resolve(false);
      const st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (!st || !st.port) return resolve(false);
      const req = http.get({
        hostname: '127.0.0.1',
        port: st.port,
        path: '/health',
        timeout: 1000,
      }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(Boolean(parsed && parsed.ok && parsed.service === 'antigravity-computer-use-worker'));
          } catch { resolve(false); }
        });
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    } catch {
      resolve(false);
    }
  });
}

async function startBackgroundWorker() {
  if (process.platform !== 'win32') return;
  if (!fs.existsSync(WORKER_DST)) return;
  if (await checkExistingWorkerAlive()) return;
  if (workerChild && !workerChild.killed) return;
  try {
    workerChild = spawn('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', WORKER_DST, '-StateDir', RUNTIME_DIR,
    ], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
    });
    workerChild.on('exit', () => { workerChild = null; });
    workerChild.on('error', () => { workerChild = null; });
  } catch {
    workerChild = null;
  }
}

function stopBackgroundWorker() {
  if (workerChild && !workerChild.killed) {
    try { workerChild.kill(); } catch {}
    workerChild = null;
  }
}

function init() {
  if (process.platform !== 'win32') return;
  try { syncRuntimeFiles(); } catch (e) { console.warn('[ag-ko] computer_use sync failed:', e && e.message); }
  try { ensureMcpConfigRegistered(); } catch (e) { console.warn('[ag-ko] computer_use mcp register failed:', e && e.message); }
  void startBackgroundWorker();
  app.on('before-quit', stopBackgroundWorker);
}

if (app.isReady()) init();
else app.whenReady().then(init).catch(() => {});

module.exports = { syncRuntimeFiles, ensureMcpConfigRegistered, startBackgroundWorker, stopBackgroundWorker };
