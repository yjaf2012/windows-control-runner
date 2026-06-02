#!/usr/bin/env node
'use strict';

/**
 * MCP stdio server for Windows Control Runner.
 * It exposes stable Codex tools that wrap the project's CLI entrypoints.
 */

const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..', '..');
const CLI = path.join(ROOT, 'src', 'cli.cjs');

function runNodeCli(args, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs || 180000);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...(opts.env || {}) },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('CLI timed out after ' + timeoutMs + 'ms'));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

function compactOutput(result, limit = 12000) {
  const text = [
    result.stdout ? 'STDOUT:\n' + result.stdout : '',
    result.stderr ? 'STDERR:\n' + result.stderr : '',
  ].filter(Boolean).join('\n\n');
  return text.length > limit ? text.slice(0, limit) + '\n...[truncated]' : text;
}

async function taskRun(args) {
  if (!args.goal) throw new Error('goal is required');
  const cliArgs = ['task-run', String(args.goal)];
  if (args.url) cliArgs.push(String(args.url));
  if (args.confirmed) cliArgs.push('--confirmed');
  if (args.resume) cliArgs.push('--resume');
  if (args.runDir) cliArgs.push('--run-dir', String(args.runDir));
  if (args.steps) cliArgs.push('--steps', String(args.steps));
  const result = await runNodeCli(cliArgs, { timeoutMs: args.timeoutMs || 600000 });
  return { ...result, output: compactOutput(result, 20000) };
}

async function browserObserve(args) {
  const cliArgs = ['browser-observe'];
  if (args.url) cliArgs.push(String(args.url));
  const result = await runNodeCli(cliArgs, { timeoutMs: args.timeoutMs || 120000 });
  return { ...result, output: compactOutput(result) };
}

async function browserOpenLogin(args) {
  if (!args.url) throw new Error('url is required');
  const result = await runNodeCli(['browser-open-login', String(args.url)], { timeoutMs: args.timeoutMs || 120000 });
  return { ...result, output: compactOutput(result) };
}

async function tabList(args) {
  const result = await runNodeCli(['tab-list'], { timeoutMs: args.timeoutMs || 60000 });
  return { ...result, output: compactOutput(result) };
}

async function tabNew(args) {
  if (!args.url) throw new Error('url is required');
  const result = await runNodeCli(['tab-new', String(args.url)], { timeoutMs: args.timeoutMs || 60000 });
  return { ...result, output: compactOutput(result) };
}

async function tabSwitch(args) {
  if (args.index === undefined) throw new Error('index is required');
  const result = await runNodeCli(['tab-switch', String(args.index)], { timeoutMs: args.timeoutMs || 60000 });
  return { ...result, output: compactOutput(result) };
}

async function tabClose(args) {
  const cliArgs = ['tab-close'];
  if (args.tabId) cliArgs.push(String(args.tabId));
  const result = await runNodeCli(cliArgs, { timeoutMs: args.timeoutMs || 60000 });
  return { ...result, output: compactOutput(result) };
}

const ALLOWED_CLI_COMMANDS = new Set([
  'browser-smart',
  'browser-agent',
  'browser-observe',
  'browser-click-text',
  'browser-click-candidate',
  'browser-scroll-container',
  'browser-wait-text',
  'browser-recipe',
  'task-run',
  'tab-list',
  'tab-new',
  'tab-switch',
  'tab-close',
  'observe',
  'capture',
  'list-windows',
  'focus-window',
  'click',
  'paste',
  'press-key',
  'dump-uia',
]);

async function cliRun(args) {
  if (!args.command) throw new Error('command is required');
  const command = String(args.command);
  if (!ALLOWED_CLI_COMMANDS.has(command)) throw new Error('command is not allowed: ' + command);
  const commandArgs = Array.isArray(args.args) ? args.args.map(String) : [];
  const result = await runNodeCli([command, ...commandArgs], { timeoutMs: args.timeoutMs || 300000 });
  return { ...result, output: compactOutput(result, 20000) };
}

const TOOLS = [
  {
    name: 'task_run',
    description: 'Run the resilient LLM-controlled browser automation task runner. Best default for dynamic browser tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'Natural-language browser task goal.' },
        url: { type: 'string', description: 'Optional starting URL.' },
        steps: { type: 'number', description: 'Maximum steps, default 20.' },
        confirmed: { type: 'boolean', description: 'Allow high-risk actions only when the user explicitly confirmed.' },
        resume: { type: 'boolean', description: 'Resume from a checkpoint.' },
        runDir: { type: 'string', description: 'Run directory for resume or output control.' },
        timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds.' }
      },
      required: ['goal']
    }
  },
  {
    name: 'browser_observe',
    description: 'Observe the current or target Edge page and save screenshot/page model output.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, timeoutMs: { type: 'number' } } }
  },
  {
    name: 'browser_open_login',
    description: 'Open Edge with the persistent profile so the user can log in once manually.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['url'] }
  },
  {
    name: 'tab_list',
    description: 'List open Edge tabs.',
    inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' } } }
  },
  {
    name: 'tab_new',
    description: 'Open a new Edge tab.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['url'] }
  },
  {
    name: 'tab_switch',
    description: 'Switch to an Edge tab by zero-based index.',
    inputSchema: { type: 'object', properties: { index: { type: 'number' }, timeoutMs: { type: 'number' } }, required: ['index'] }
  },
  {
    name: 'tab_close',
    description: 'Close current or specified Edge tab.',
    inputSchema: { type: 'object', properties: { tabId: { type: 'string' }, timeoutMs: { type: 'number' } } }
  },
  {
    name: 'cli_run',
    description: 'Run an allowed Windows Control Runner CLI command.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Allowed CLI command name.' },
        args: { type: 'array', items: { type: 'string' }, description: 'Command arguments.' },
        timeoutMs: { type: 'number' }
      },
      required: ['command']
    }
  }
];

const HANDLERS = {
  task_run: taskRun,
  browser_observe: browserObserve,
  browser_open_login: browserOpenLogin,
  tab_list: tabList,
  tab_new: tabNew,
  tab_switch: tabSwitch,
  tab_close: tabClose,
  cli_run: cliRun,
};

function jsonRpcError(id, code, message, data) {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message, data } });
}

function jsonRpcResult(id, result) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

async function handleRequest(line) {
  let req;
  try { req = JSON.parse(line); }
  catch {
    console.log(jsonRpcError(null, -32700, 'Parse error'));
    return;
  }
  const id = req.id;
  try {
    if (req.method === 'initialize') {
      console.log(jsonRpcResult(id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'windows-control-runner', version: '1.0.0' }
      }));
      return;
    }
    if (req.method === 'notifications/initialized') return;
    if (req.method === 'tools/list') {
      console.log(jsonRpcResult(id, { tools: TOOLS }));
      return;
    }
    if (req.method === 'tools/call') {
      const { name, arguments: toolArgs } = req.params || {};
      const handler = HANDLERS[name];
      if (!handler) {
        console.log(jsonRpcError(id, -32601, 'Unknown tool: ' + name));
        return;
      }
      const result = await handler(toolArgs || {});
      console.log(jsonRpcResult(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }));
      return;
    }
    if (req.method === 'ping') {
      console.log(jsonRpcResult(id, { status: 'ok' }));
      return;
    }
    if (id != null) console.log(jsonRpcError(id, -32601, 'Method not found: ' + req.method));
  } catch (err) {
    console.log(jsonRpcError(id, -32603, err.message));
  }
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('Windows Control Runner MCP server. Start without arguments for stdio.');
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin });
let pending = 0;
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  pending++;
  handleRequest(trimmed).finally(() => { pending--; });
});
process.stdin.on('end', () => {
  const timer = setInterval(() => {
    if (pending === 0) {
      clearInterval(timer);
      process.exit(0);
    }
  }, 50);
});
