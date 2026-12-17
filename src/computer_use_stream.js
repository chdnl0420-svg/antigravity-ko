'use strict';

// Antigravity Computer Use — Gemini Live API 실시간 스트리밍 엔진
// Node.js 24 내장 WebSocket + 기존 computer_use_worker.ps1 HTTP 워커 재사용 (외부 의존성 0개)

const fs = require('node:fs');

const DEFAULT_STREAMING_MODELS = [
  'gemini-live-2.5-flash-preview',
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-2.5-flash',
  'gemini-2.0-flash-live-001',
];

const STREAM_TOOL_DECLARATIONS = [
  {
    name: 'click',
    description: 'Move mouse to (x, y) in desktop coordinates and click.',
    parameters: {
      type: 'OBJECT',
      properties: {
        x: { type: 'INTEGER', description: 'Desktop X coordinate' },
        y: { type: 'INTEGER', description: 'Desktop Y coordinate' },
        button: { type: 'STRING', description: 'left, right, or middle (default: left)' },
        clicks: { type: 'INTEGER', description: '1 for single click, 2 for double click' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'mouse_move',
    description: 'Move mouse cursor to (x, y) without clicking.',
    parameters: {
      type: 'OBJECT',
      properties: {
        x: { type: 'INTEGER' },
        y: { type: 'INTEGER' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'drag',
    description: 'Drag mouse from (fromX, fromY) to (toX, toY).',
    parameters: {
      type: 'OBJECT',
      properties: {
        fromX: { type: 'INTEGER' },
        fromY: { type: 'INTEGER' },
        toX: { type: 'INTEGER' },
        toY: { type: 'INTEGER' },
        durationMs: { type: 'INTEGER' },
      },
      required: ['fromX', 'fromY', 'toX', 'toY'],
    },
  },
  {
    name: 'scroll',
    description: 'Scroll mouse wheel (deltaY > 0 scrolls up, deltaY < 0 scrolls down; 120 per notch).',
    parameters: {
      type: 'OBJECT',
      properties: {
        x: { type: 'INTEGER' },
        y: { type: 'INTEGER' },
        deltaY: { type: 'INTEGER' },
      },
      required: ['deltaY'],
    },
  },
  {
    name: 'type_text',
    description: 'Type arbitrary Unicode text (Korean, English, symbols).',
    parameters: {
      type: 'OBJECT',
      properties: {
        text: { type: 'STRING' },
      },
      required: ['text'],
    },
  },
  {
    name: 'press_key',
    description: 'Press a key or shortcut (e.g. "Enter", "Ctrl+C", "Alt+Tab", "Tab", "Escape").',
    parameters: {
      type: 'OBJECT',
      properties: {
        keys: { type: 'STRING' },
      },
      required: ['keys'],
    },
  },
  {
    name: 'focus_window',
    description: 'Bring a window matching titleContains or hwnd to the foreground.',
    parameters: {
      type: 'OBJECT',
      properties: {
        titleContains: { type: 'STRING' },
        hwnd: { type: 'INTEGER' },
      },
    },
  },
  {
    name: 'list_windows',
    description: 'List visible desktop windows with hwnd, title, processName, and rect.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'wait',
    description: 'Wait for a short duration in milliseconds (100..3000) for UI transitions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        ms: { type: 'INTEGER' },
      },
      required: ['ms'],
    },
  },
  {
    name: 'batch_actions',
    description: 'Execute 1 to 10 consecutive input actions in one call for predictable sequences or fast combos. Allowed sub-actions: click, mouse_move, drag, scroll, type_text, press_key, wait.',
    parameters: {
      type: 'OBJECT',
      properties: {
        steps: {
          type: 'ARRAY',
          description: '1 to 10 ordered action step objects (pass JSON objects directly, not JSON strings). Example: [{"action":"click","x":100,"y":200}].',
          items: {
            type: 'OBJECT',
            properties: {
              action: {
                type: 'STRING',
                enum: ['click', 'mouse_move', 'drag', 'scroll', 'type_text', 'press_key', 'wait'],
                description: 'Sub-action name: click, mouse_move, drag, scroll, type_text, press_key, or wait',
              },
              x: { type: 'INTEGER' },
              y: { type: 'INTEGER' },
              button: { type: 'STRING' },
              clicks: { type: 'INTEGER' },
              fromX: { type: 'INTEGER' },
              fromY: { type: 'INTEGER' },
              toX: { type: 'INTEGER' },
              toY: { type: 'INTEGER' },
              durationMs: { type: 'INTEGER' },
              deltaY: { type: 'INTEGER' },
              text: { type: 'STRING' },
              keys: { type: 'STRING' },
              ms: { type: 'INTEGER', description: 'Wait duration in ms (0..1000)' },
              delayMs: { type: 'INTEGER', description: 'Optional delay after step in ms (0..1000, default 60)' },
            },
            required: ['action'],
          },
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'finish_task',
    description: 'Call this immediately when the requested goal is completed or cannot proceed further.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'completed or blocked' },
        summary: { type: 'STRING', description: 'Brief Korean summary of what was done or why it stopped.' },
      },
      required: ['status', 'summary'],
    },
  },
];

const ALLOWED_TOOLS = new Set([
  'click',
  'mouse_move',
  'drag',
  'scroll',
  'type_text',
  'press_key',
  'focus_window',
  'list_windows',
  'wait',
  'batch_actions',
  'finish_task',
]);

const ALLOWED_BATCH_SUB_ACTIONS = new Set([
  'click',
  'mouse_move',
  'drag',
  'scroll',
  'type_text',
  'press_key',
  'wait',
]);

const ALLOWED_MOUSE_BUTTONS = new Set(['left', 'right', 'middle']);
const ALLOWED_FINISH_STATUSES = new Set(['completed', 'blocked', 'error']);

function maskApiKey(key) {
  const s = typeof key === 'string' ? key.trim() : '';
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function redactSecretString(input, secret) {
  let out = typeof input === 'string'
    ? input
    : (input instanceof Error ? (input.message || String(input)) : String(input ?? ''));
  const s = typeof secret === 'string' ? secret.trim() : '';
  if (s) {
    out = out.split(s).join('[REDACTED]');
    try {
      const enc = encodeURIComponent(s);
      if (enc && enc !== s) out = out.split(enc).join('[REDACTED]');
    } catch {}
  }
  out = out.replace(/([?&]key=)[^&\s"'<>]+/gi, '$1[REDACTED]');
  out = out.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]');
  return out;
}

// 문자열뿐 아니라 객체/배열 내부(actionLog, type_text.text 등)까지 재귀적으로 시크릿을 마스킹한다.
function redactSecrets(input, secret, seen = new WeakSet()) {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string' || input instanceof Error) {
    return redactSecretString(input, secret);
  }
  if (typeof input !== 'object') return input;
  if (seen.has(input)) return '[Circular]';
  seen.add(input);
  if (Array.isArray(input)) {
    return input.map(item => redactSecrets(item, secret, seen));
  }
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    const safeKey = redactSecretString(k, secret);
    out[safeKey] = redactSecrets(v, secret, seen);
  }
  return out;
}

function isStrictFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isStrictInteger(v) {
  return typeof v === 'number' && Number.isInteger(v);
}

function resolveScreenBounds(statusRes) {
  const vs = statusRes?.virtualScreen;
  const left = isStrictFiniteNumber(vs?.left) ? vs.left : 0;
  const top = isStrictFiniteNumber(vs?.top) ? vs.top : 0;
  const width = isStrictFiniteNumber(vs?.width) && vs.width > 0 ? vs.width : 1920;
  const height = isStrictFiniteNumber(vs?.height) && vs.height > 0 ? vs.height : 1080;
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function resolveCoord(x, y, bounds) {
  if (!isStrictFiniteNumber(x) || !isStrictFiniteNumber(y)) return null;
  const rx = Math.round(x);
  const ry = Math.round(y);
  // 반올림된 정수 좌표가 배타적 상한 [left, left + width), [top, top + height) 안에 있어야 한다.
  if (rx < bounds.left || rx >= bounds.left + bounds.width) return null;
  if (ry < bounds.top || ry >= bounds.top + bounds.height) return null;
  return { x: rx, y: ry };
}

function validateToolCall(name, rawArgs, bounds) {
  if (typeof name !== 'string' || !ALLOWED_TOOLS.has(name)) {
    return { ok: false, error: 'TOOL_NOT_ALLOWED', message: `허용되지 않은 도구 호출입니다: ${String(name)}` };
  }
  const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) ? rawArgs : {};

  switch (name) {
    case 'click': {
      const pt = resolveCoord(args.x, args.y, bounds);
      if (!pt) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'click 좌표(x, y)가 유효한 화면 범위를 벗어났습니다.' };
      }
      let button = 'left';
      if (args.button !== undefined) {
        if (typeof args.button !== 'string' || !ALLOWED_MOUSE_BUTTONS.has(args.button)) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: `허용되지 않은 마우스 버튼입니다: ${String(args.button)}` };
        }
        button = args.button;
      }
      let clicks = 1;
      if (args.clicks !== undefined) {
        if (!isStrictInteger(args.clicks) || args.clicks < 1 || args.clicks > 3) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'click 횟수(clicks)는 1..3 정수여야 합니다.' };
        }
        clicks = args.clicks;
      }
      return { ok: true, args: { x: pt.x, y: pt.y, button, clicks } };
    }
    case 'mouse_move': {
      const pt = resolveCoord(args.x, args.y, bounds);
      if (!pt) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'mouse_move 좌표(x, y)가 유효한 화면 범위를 벗어났습니다.' };
      }
      return { ok: true, args: { x: pt.x, y: pt.y } };
    }
    case 'drag': {
      const from = resolveCoord(args.fromX, args.fromY, bounds);
      const to = resolveCoord(args.toX, args.toY, bounds);
      if (!from || !to) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'drag 시작/종료 좌표가 유효한 화면 범위를 벗어났습니다.' };
      }
      const out = { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y };
      if (args.durationMs !== undefined) {
        if (!isStrictFiniteNumber(args.durationMs) || args.durationMs < 50 || args.durationMs > 5000) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'drag durationMs는 50..5000 범위의 숫자여야 합니다.' };
        }
        out.durationMs = Math.round(args.durationMs);
      }
      return { ok: true, args: out };
    }
    case 'scroll': {
      if (!isStrictFiniteNumber(args.deltaY) || Math.abs(args.deltaY) > 2400) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'scroll deltaY는 -2400..2400 범위의 유한 숫자여야 합니다.' };
      }
      const out = { deltaY: Math.round(args.deltaY) };
      if (args.x !== undefined || args.y !== undefined) {
        const pt = resolveCoord(args.x, args.y, bounds);
        if (!pt) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'scroll 좌표(x, y)가 유효한 화면 범위를 벗어났습니다.' };
        }
        out.x = pt.x;
        out.y = pt.y;
      }
      return { ok: true, args: out };
    }
    case 'type_text': {
      if (typeof args.text !== 'string' || args.text.length === 0 || args.text.length > 2000) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'type_text의 text는 1..2000자 문자열이어야 합니다.' };
      }
      return { ok: true, args: { text: args.text } };
    }
    case 'press_key': {
      if (typeof args.keys !== 'string' || !args.keys.trim() || args.keys.length > 64) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'press_key의 keys는 1..64자 문자열이어야 합니다.' };
      }
      return { ok: true, args: { keys: args.keys.trim() } };
    }
    case 'focus_window': {
      const out = {};
      if (args.hwnd !== undefined) {
        if (!isStrictInteger(args.hwnd) || args.hwnd <= 0) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'focus_window의 hwnd는 양의 정수여야 합니다.' };
        }
        out.hwnd = args.hwnd;
      }
      if (args.titleContains !== undefined) {
        if (typeof args.titleContains !== 'string' || !args.titleContains.trim() || args.titleContains.length > 200) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'focus_window의 titleContains는 1..200자 문자열이어야 합니다.' };
        }
        out.titleContains = args.titleContains.trim();
      }
      if (out.hwnd === undefined && out.titleContains === undefined) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'focus_window는 hwnd 또는 titleContains 중 하나가 필요합니다.' };
      }
      return { ok: true, args: out };
    }
    case 'list_windows':
      return { ok: true, args: {} };
    case 'wait': {
      if (!isStrictFiniteNumber(args.ms) || args.ms < 0 || args.ms > 5000) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'wait ms는 0..5000 범위의 숫자여야 합니다.' };
      }
      return { ok: true, args: { ms: Math.round(args.ms) } };
    }
    case 'batch_actions': {
      let rawSteps = args.steps;
      if (typeof rawSteps === 'string') {
        if (rawSteps.length > 32768) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'batch_actions steps 문자열이 너무 깁니다.' };
        }
        try {
          rawSteps = JSON.parse(rawSteps);
        } catch {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'batch_actions steps JSON 파싱에 실패했습니다.' };
        }
      }
      if (!Array.isArray(rawSteps) || rawSteps.length < 1 || rawSteps.length > 10) {
        return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'batch_actions steps는 1..10개 항목의 배열이어야 합니다.' };
      }
      const normalizedSteps = [];
      for (let i = 0; i < rawSteps.length; i += 1) {
        let rawStep = rawSteps[i];
        if (typeof rawStep === 'string') {
          if (rawStep.length > 8192) {
            return { ok: false, error: 'INVALID_TOOL_ARGS', message: `batch_actions steps[${i}] 문자열이 너무 깁니다.` };
          }
          try {
            rawStep = JSON.parse(rawStep);
          } catch {
            return { ok: false, error: 'INVALID_TOOL_ARGS', message: `batch_actions steps[${i}] JSON 파싱에 실패했습니다.` };
          }
        }
        if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: `batch_actions steps[${i}]는 객체여야 합니다.` };
        }
        const subAction = rawStep.action;
        if (typeof subAction !== 'string' || !ALLOWED_BATCH_SUB_ACTIONS.has(subAction)) {
          return { ok: false, error: 'TOOL_NOT_ALLOWED', message: `batch_actions에서 허용되지 않은 서브 액션입니다: ${String(subAction)}` };
        }
        let delayMs = 60;
        if (rawStep.delayMs !== undefined) {
          if (!isStrictFiniteNumber(rawStep.delayMs)) {
            return { ok: false, error: 'INVALID_TOOL_ARGS', message: `batch_actions steps[${i}].delayMs는 숫자여야 합니다.` };
          }
          delayMs = Math.max(0, Math.min(1000, Math.round(rawStep.delayMs)));
        }
        let subArgs;
        if (subAction === 'wait') {
          if (!isStrictFiniteNumber(rawStep.ms) || rawStep.ms < 0) {
            return { ok: false, error: 'INVALID_TOOL_ARGS', message: `batch_actions steps[${i}](wait)의 ms는 0 이상의 숫자여야 합니다.` };
          }
          subArgs = { ms: Math.max(0, Math.min(1000, Math.round(rawStep.ms))) };
        } else {
          const subVal = validateToolCall(subAction, rawStep, bounds);
          if (!subVal.ok) {
            return {
              ok: false,
              error: subVal.error,
              message: `batch_actions steps[${i}](${subAction}): ${subVal.message}`,
            };
          }
          subArgs = subVal.args;
        }
        normalizedSteps.push({ action: subAction, args: subArgs, delayMs });
      }
      return { ok: true, args: { steps: normalizedSteps } };
    }
    case 'finish_task': {
      let status = 'completed';
      if (args.status !== undefined) {
        if (typeof args.status !== 'string' || !ALLOWED_FINISH_STATUSES.has(args.status.trim())) {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'finish_task status는 completed/blocked/error 중 하나여야 합니다.' };
        }
        status = args.status.trim();
      }
      let summary = '작업을 완료했습니다.';
      if (args.summary !== undefined) {
        if (typeof args.summary !== 'string') {
          return { ok: false, error: 'INVALID_TOOL_ARGS', message: 'finish_task summary는 문자열이어야 합니다.' };
        }
        if (args.summary.trim()) summary = args.summary.trim();
      }
      return { ok: true, args: { status, summary } };
    }
    default:
      return { ok: false, error: 'TOOL_NOT_ALLOWED', message: `허용되지 않은 도구 호출입니다: ${name}` };
  }
}

function getStreamingGateStatus(settings) {
  const enabled = settings?.enabled !== false;
  const streamingEnabled = settings?.streamingEnabled === true;
  const apiKey = typeof settings?.geminiApiKey === 'string' ? settings.geminiApiKey.trim() : '';
  const hasApiKey = apiKey.length > 0;
  const streamingModel = typeof settings?.streamingModel === 'string' && settings.streamingModel.trim()
    ? settings.streamingModel.trim()
    : DEFAULT_STREAMING_MODELS[0];

  let ready = false;
  let error = null;
  let message = '스트리밍 컴퓨터 사용이 준비되었습니다.';

  if (!enabled) {
    error = 'DISABLED';
    message = '설정에서 컴퓨터 사용 기능이 꺼져 있습니다. 설정 > 컴퓨터 사용을 먼저 켜 주세요.';
  } else if (!streamingEnabled) {
    error = 'STREAMING_DISABLED';
    message = '설정에서 스트리밍 컴퓨터 사용 옵션이 꺼져 있습니다. 설정 > 컴퓨터 사용 > 스트리밍 컴퓨터 사용을 켜 주세요.';
  } else if (!hasApiKey) {
    error = 'API_KEY_NOT_CONFIGURED';
    message = 'Gemini API Key가 설정되어 있지 않습니다. 설정 > 컴퓨터 사용 > Gemini API Key를 입력한 뒤 다시 시도해 주세요.';
  } else {
    ready = true;
  }

  return {
    ok: ready,
    ready,
    enabled,
    streamingEnabled,
    hasApiKey,
    apiKeyMasked: maskApiKey(apiKey),
    model: streamingModel,
    error,
    message,
  };
}

function buildSystemInstruction(statusRes, captureMeta, goal) {
  const vs = statusRes?.virtualScreen || {};
  const monitors = Array.isArray(statusRes?.monitors) ? statusRes.monitors : [];
  const monDesc = monitors.map((m, i) =>
    `#${i}(${m.left},${m.top},${m.width}x${m.height}${m.primary ? ',primary' : ''})`
  ).join(', ');
  const cropInfo = captureMeta && typeof captureMeta.cropWidth === 'number'
    ? `Currently streaming cropped window region: origin=(${captureMeta.cropX}, ${captureMeta.cropY}), size=${captureMeta.cropWidth}x${captureMeta.cropHeight}.`
    : `VirtualScreen bounds: left=${vs.left ?? 0}, top=${vs.top ?? 0}, width=${vs.width ?? 1920}, height=${vs.height ?? 1080}. Monitors: ${monDesc || 'primary'}.`;

  return [
    'You are a high-speed Windows desktop automation agent operating via a live screen stream.',
    cropInfo,
    'Always pass absolute desktop coordinates (x, y) to mouse tools. If a window crop is shown, convert relative position to desktop coordinates using cropX/cropY + relative offset.',
    'Choose action granularity adaptively based on screen predictability:',
    '- 1 action (single tool call): unfamiliar screen, popups/window transitions, login/security prompts, or precision clicks where the next UI state is uncertain.',
    '- 2~4 actions (batch_actions short combo): real-time games (e.g., POE2 move+skill+dodge, 2048 2~3 predicted moves) where both speed and visual reaction matter.',
    '- 5~10 actions (batch_actions long routine): fixed-layout forms, fixed menu navigation, or repetitive clicks where positions are predictable.',
    'Act decisively using tool calls. Keep actions accurate, minimal, and safe.',
    'Never perform irreversible destructive actions (like deleting important files or completing payments) without explicit instruction.',
    'As soon as the goal is achieved (or if blocked by login/CAPTCHA/error), immediately call finish_task with status and a concise Korean summary.',
    `User goal: ${goal}`,
  ].join('\n');
}

function connectLiveModel({ apiKey, model, systemInstruction, connectTimeoutMs = 12000, WebSocketImpl = globalThis.WebSocket }) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocketImpl !== 'function') {
      reject(new Error('현재 Node 런타임에서 WebSocket을 지원하지 않습니다. (Node 22+ 필요)'));
      return;
    }
    const cleanModel = model.startsWith('models/') ? model : `models/${model}`;
    // Node.js 22+ undici WebSocketInit 확장({ headers }) 계약으로 x-goog-api-key 헤더 인증을 강제한다.
    // URL 쿼리(?key=...) 폴백은 시크릿 노출 위험이 있으므로 절대 허용하지 않고, 미지원 런타임은 즉시 거부한다.
    const url = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
    let settled = false;
    let ws;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws && ws.close(); } catch {}
      reject(new Error(`Gemini Live API 연결 시간 초과 (${model})`));
    }, connectTimeoutMs);

    try {
      ws = new WebSocketImpl(url, { headers: { 'x-goog-api-key': apiKey } });
    } catch (err) {
      clearTimeout(timer);
      const isHeaderUnsupported = err instanceof SyntaxError || err instanceof TypeError;
      const outErr = new Error(
        isHeaderUnsupported
          ? '현재 런타임 WebSocket이 x-goog-api-key 헤더 옵션을 지원하지 않습니다. (Node 22+ / Electron Node 22+ 필요)'
          : redactSecrets(err?.message || String(err), apiKey)
      );
      if (isHeaderUnsupported) outErr.code = 'WEBSOCKET_HEADERS_UNSUPPORTED';
      reject(outErr);
      return;
    }

    const fail = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      reject(new Error(redactSecrets(reason, apiKey)));
    };

    ws.addEventListener('open', () => {
      const isNativeAudio = /native-audio/i.test(cleanModel);
      const setupPayload = {
        setup: {
          model: cleanModel,
          generationConfig: {
            responseModalities: isNativeAudio ? ['AUDIO'] : ['TEXT'],
            temperature: 0.2,
          },
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          tools: [
            { functionDeclarations: STREAM_TOOL_DECLARATIONS },
          ],
        },
      };
      try {
        ws.send(JSON.stringify(setupPayload));
      } catch (err) {
        fail(`setup 전송 실패: ${err?.message || err}`);
      }
    });

    ws.addEventListener('message', async (ev) => {
      if (settled) return;
      try {
        const raw = typeof ev.data === 'string'
          ? ev.data
          : (ev.data instanceof Blob ? await ev.data.text() : Buffer.from(ev.data).toString('utf8'));
        const msg = JSON.parse(raw);
        if (msg && msg.setupComplete !== undefined) {
          settled = true;
          clearTimeout(timer);
          resolve({ ws, model: cleanModel });
        } else if (msg && msg.error) {
          fail(`Live API 오류 (${model}): ${msg.error.message || JSON.stringify(msg.error)}`);
        }
      } catch {}
    });

    ws.addEventListener('error', (ev) => {
      fail(`WebSocket 오류 (${model}): ${ev?.message || 'connection error'}`);
    });

    ws.addEventListener('close', (ev) => {
      if (!settled) {
        fail(`WebSocket 연결 종료 (${model}, code=${ev.code}${ev.reason ? ', ' + ev.reason : ''})`);
      }
    });
  });
}

async function runStreamingComputerUse({ goal, callWorker, callEndSession, settings, options = {}, WebSocketImpl = globalThis.WebSocket }) {
  const gate = getStreamingGateStatus(settings);
  if (!gate.ready) {
    return {
      ok: false,
      error: gate.error,
      message: gate.message,
      gate,
    };
  }

  const trimmedGoal = String(goal || '').trim();
  if (!trimmedGoal) {
    return {
      ok: false,
      error: 'MISSING_GOAL',
      message: '스트리밍 컴퓨터 사용으로 수행할 목표(goal)를 입력해 주세요.',
    };
  }

  const apiKey = settings.geminiApiKey.trim();
  const fps = Math.min(3, Math.max(0.5, Number(options.fps) || 1.5));
  const maxSeconds = Math.min(180, Math.max(5, Number(options.maxSeconds) || 60));
  const maxActions = Math.min(120, Math.max(1, Number(options.maxActions) || 40));
  const maxWidth = typeof options.maxWidth === 'number' && Number.isFinite(options.maxWidth) ? options.maxWidth : 960;
  const quality = typeof options.quality === 'number' && Number.isFinite(options.quality) ? options.quality : 60;
  const nudgeBaseMs = Math.max(10, Math.min(5000, Number(options.nudgeBaseMs) || 450));
  const maxEmptyTurns = Math.max(1, Math.min(20, Number(options.maxEmptyTurns) || 5));
  const startedAt = Date.now();
  const deadlineMs = startedAt + maxSeconds * 1000;

  const shotParams = { format: 'jpeg', maxWidth, quality };
  if (typeof options.monitor === 'number' && Number.isFinite(options.monitor)) shotParams.monitor = options.monitor;
  if (typeof options.hwnd === 'number' && Number.isFinite(options.hwnd)) shotParams.hwnd = options.hwnd;
  if (typeof options.windowTitle === 'string' && options.windowTitle.trim()) shotParams.windowTitle = options.windowTitle.trim();

  const inFlightPromises = new Set();
  const trackInFlight = (promise) => {
    const p = Promise.resolve(promise);
    inFlightPromises.add(p);
    p.then(
      () => { inFlightPromises.delete(p); },
      () => { inFlightPromises.delete(p); }
    );
    return p;
  };

  const settleInFlight = async (capMs = 2500) => {
    if (inFlightPromises.size === 0) return;
    await Promise.race([
      Promise.allSettled([...inFlightPromises]),
      new Promise(r => setTimeout(r, capMs)),
    ]);
  };

  const cleanupSession = async () => {
    try {
      if (typeof callEndSession === 'function') {
        await callEndSession();
      } else {
        await callWorker('end_session', {});
      }
    } catch {}
  };

  const callWorkerWithinDeadline = async (action, params) => {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      const err = new Error(`제한 시간(${maxSeconds}초)에 도달해 스트리밍 세션을 종료했습니다.`);
      err.code = 'TIMEOUT';
      throw err;
    }
    let timer = null;
    try {
      return await Promise.race([
        trackInFlight(callWorker(action, params)),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error(`제한 시간(${maxSeconds}초)에 도달해 스트리밍 세션을 종료했습니다.`);
            err.code = 'TIMEOUT';
            reject(err);
          }, remainingMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  // 1) 워커 상태 확인 (공통 deadlineMs 예산 적용)
  let statusRes;
  try {
    statusRes = await callWorkerWithinDeadline('status', {});
  } catch (err) {
    if (err && err.code === 'TIMEOUT') {
      return {
        ok: false,
        completed: false,
        error: 'TIMEOUT',
        status: 'timeout',
        summary: err.message,
      };
    }
    throw err;
  }
  if (!statusRes || statusRes.ok === false) {
    return {
      ok: false,
      completed: false,
      error: statusRes?.error || 'WORKER_UNAVAILABLE',
      message: statusRes?.message || '컴퓨터 사용 워커에 연결할 수 없습니다.',
    };
  }
  if (statusRes.emergencyStopped) {
    return {
      ok: false,
      completed: false,
      error: 'EMERGENCY_STOPPED',
      message: 'Esc 긴급 중지 상태입니다. 재개(computer_resume) 후 다시 시도해 주세요.',
    };
  }

  const screenBounds = resolveScreenBounds(statusRes);

  // 초기 캡처부터 전체 세션 종료까지 try/finally로 감싸 예외 시에도 end_session 정리를 보장한다.
  try {
    let firstShot;
    try {
      firstShot = await callWorkerWithinDeadline('screenshot', shotParams);
    } catch (err) {
      if (err && err.code === 'TIMEOUT') {
        return {
          ok: false,
          completed: false,
          error: 'TIMEOUT',
          status: 'timeout',
          summary: err.message,
        };
      }
      throw err;
    }
    if (!firstShot || firstShot.ok === false || !firstShot.path) {
      return {
        ok: false,
        completed: false,
        error: firstShot?.error || 'SCREENSHOT_FAILED',
        message: firstShot?.message || '초기 화면 캡처에 실패했습니다.',
      };
    }

    const systemInstruction = buildSystemInstruction(statusRes, firstShot, trimmedGoal);

    // 2) Gemini Live API WebSocket 연결 (설정 모델 우선 + 지원 모델 폴백, 공통 deadlineMs 예산 준수)
    const candidates = [];
    if (typeof settings.streamingModel === 'string' && settings.streamingModel.trim()) {
      candidates.push(settings.streamingModel.trim());
    }
    for (const m of DEFAULT_STREAMING_MODELS) {
      if (!candidates.includes(m)) candidates.push(m);
    }

    let conn = null;
    const connectErrors = [];
    for (const candidate of candidates) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        return {
          ok: false,
          completed: false,
          error: 'TIMEOUT',
          status: 'timeout',
          summary: `제한 시간(${maxSeconds}초) 내에 Gemini Live API에 연결하지 못했습니다.`,
        };
      }
      try {
        conn = await connectLiveModel({
          apiKey,
          model: candidate,
          systemInstruction,
          connectTimeoutMs: Math.min(12000, remainingMs),
          WebSocketImpl,
        });
        break;
      } catch (err) {
        if (err && err.code === 'WEBSOCKET_HEADERS_UNSUPPORTED') {
          return {
            ok: false,
            completed: false,
            error: 'WEBSOCKET_HEADERS_UNSUPPORTED',
            message: err.message,
          };
        }
        connectErrors.push(redactSecrets(err?.message || String(err), apiKey));
      }
    }

    if (!conn) {
      return {
        ok: false,
        completed: false,
        error: 'LIVE_API_CONNECT_FAILED',
        message: redactSecrets(`Gemini Live API 연결에 실패했습니다. API Key 유효성과 네트워크를 확인해 주세요. (${connectErrors[0] || 'unknown error'})`, apiKey),
        triedModels: candidates,
      };
    }

    const { ws, model } = conn;
    const actionLog = [];
    let frameCount = 0;
    let lastShot = firstShot;
    let stopped = false;
    let frameInFlight = false;
    let actionQueue = Promise.resolve();
    let modelTextNotes = [];

    const sendJson = (obj) => {
      if (stopped || ws.readyState !== 1) return false;
      try {
        ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    };

    const sendShotFrame = (shot) => {
      if (!shot || !shot.path || stopped || ws.readyState !== 1) return false;
      try {
        const b64 = fs.readFileSync(shot.path).toString('base64');
        const ok = sendJson({
          realtimeInput: {
            mediaChunks: [
              {
                mimeType: shot.mimeType || 'image/jpeg',
                data: b64,
              },
            ],
          },
        });
        if (ok) {
          frameCount += 1;
          lastShot = shot;
        }
        return ok;
      } catch {
        return false;
      }
    };

    const captureAndSendFrame = async () => {
      if (stopped || frameInFlight || ws.readyState !== 1) return;
      frameInFlight = true;
      try {
        const shot = await trackInFlight(callWorker('screenshot', shotParams));
        if (stopped) return;
        if (shot && shot.ok !== false && shot.path) {
          sendShotFrame(shot);
        } else if (shot && shot.error === 'EMERGENCY_STOPPED') {
          finishNow({
            ok: false,
            completed: false,
            error: 'EMERGENCY_STOPPED',
            status: 'emergency_stopped',
            summary: 'Esc 긴급 중지가 감지되어 스트리밍 세션을 즉시 중단했습니다.',
          });
        }
      } catch {} finally {
        frameInFlight = false;
      }
    };

    let resolveDone;
    const donePromise = new Promise(r => { resolveDone = r; });

    let frameTimer = null;
    let deadlineTimer = null;
    let nudgeTimer = null;
    let activeToolCallBatches = 0;
    let turnHadToolCall = false;
    let consecutiveEmptyTurns = 0;

    const clearNudgeTimer = () => {
      if (nudgeTimer) {
        clearTimeout(nudgeTimer);
        nudgeTimer = null;
      }
    };

    const scheduleContinuationNudge = (delayMs) => {
      clearNudgeTimer();
      const remainingMs = deadlineMs - Date.now();
      if (stopped || remainingMs <= 0 || actionLog.length >= maxActions) return;
      nudgeTimer = setTimeout(() => {
        nudgeTimer = null;
        if (stopped || activeToolCallBatches > 0 || ws.readyState !== 1) return;
        if (Date.now() >= deadlineMs || actionLog.length >= maxActions) return;
        sendJson({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: 'Continue observing the latest live screen and execute the next action(s) toward the goal, or call finish_task if done.',
                  },
                ],
              },
            ],
            turnComplete: true,
          },
        });
      }, Math.min(delayMs, remainingMs));
    };

    const finishNow = (result) => {
      if (stopped) return;
      stopped = true;
      clearNudgeTimer();
      if (frameTimer) { clearInterval(frameTimer); frameTimer = null; }
      if (deadlineTimer) { clearTimeout(deadlineTimer); deadlineTimer = null; }
      try { ws.close(); } catch {}
      const rawSummary = result.summary || modelTextNotes.slice(-3).join(' ').trim() || '스트리밍 세션이 종료되었습니다.';
      const payload = {
        ok: result.ok === true,
        completed: result.completed === true,
        status: result.status || (result.ok === true ? 'completed' : 'error'),
        error: result.error || undefined,
        summary: rawSummary,
        model,
        elapsedMs: Date.now() - startedAt,
        framesSent: frameCount,
        actionsExecuted: actionLog.length,
        actions: actionLog.slice(-20),
        lastScreenshot: lastShot ? { path: lastShot.path, width: lastShot.imageWidth || lastShot.width, height: lastShot.imageHeight || lastShot.height } : null,
      };
      resolveDone(redactSecrets(payload, apiKey));
    };

    const executeToolCall = async (fc) => {
      const id = fc.id || `call_${Date.now()}`;
      const name = fc.name;
      const validation = validateToolCall(name, fc.args, screenBounds);
      if (!validation.ok) {
        actionLog.push(redactSecrets({
          t: Date.now() - startedAt,
          action: String(name || 'unknown'),
          args: fc.args,
          ok: false,
          error: validation.error,
        }, apiKey));
        sendJson({
          toolResponse: {
            functionResponses: [
              {
                id,
                name: String(name || 'unknown'),
                response: { output: { ok: false, error: validation.error, message: validation.message } },
              },
            ],
          },
        });
        return;
      }

      const safeArgs = validation.args;

      if (name === 'finish_task') {
        const st = safeArgs.status;
        const summary = safeArgs.summary;
        const isSuccess = st === 'completed';
        sendJson({
          toolResponse: {
            functionResponses: [{ id, name, response: { output: { ok: true } } }],
          },
        });
        finishNow({
          ok: isSuccess,
          completed: isSuccess,
          status: st,
          summary,
        });
        return;
      }

      if (name === 'batch_actions') {
        const steps = safeArgs.steps;
        let executed = 0;
        let stoppedReason = null;
        const stepResults = [];

        for (let idx = 0; idx < steps.length; idx += 1) {
          if (stopped) {
            stoppedReason = stoppedReason || 'STOPPED';
            break;
          }
          if (Date.now() >= deadlineMs) {
            stoppedReason = 'TIMEOUT';
            finishNow({
              ok: false,
              completed: false,
              error: 'TIMEOUT',
              status: 'timeout',
              summary: `제한 시간(${maxSeconds}초)에 도달해 스트리밍 세션을 종료했습니다.`,
            });
            break;
          }
          if (actionLog.length >= maxActions) {
            stoppedReason = 'MAX_ACTIONS_REACHED';
            finishNow({
              ok: false,
              completed: false,
              error: 'MAX_ACTIONS_REACHED',
              status: 'max_actions',
              summary: `최대 액션 수(${maxActions}회)에 도달해 스트리밍 세션을 종료했습니다.`,
            });
            break;
          }

          const step = steps[idx];
          let stepRes;
          if (step.action === 'wait') {
            const waitMs = Math.min(step.args.ms, Math.max(0, deadlineMs - Date.now()));
            if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs));
            stepRes = { ok: true, waitedMs: waitMs };
          } else {
            stepRes = await trackInFlight(callWorker(step.action, step.args));
          }

          actionLog.push(redactSecrets({
            t: Date.now() - startedAt,
            action: step.action,
            args: step.args,
            ok: stepRes?.ok !== false,
            error: stepRes?.error,
            batchIndex: idx,
          }, apiKey));
          executed += 1;
          stepResults.push(redactSecrets({
            index: idx,
            action: step.action,
            ok: stepRes?.ok !== false,
            error: stepRes?.error,
          }, apiKey));

          if (stepRes && stepRes.error === 'EMERGENCY_STOPPED') {
            stoppedReason = 'EMERGENCY_STOPPED';
            finishNow({
              ok: false,
              completed: false,
              error: 'EMERGENCY_STOPPED',
              status: 'emergency_stopped',
              summary: 'Esc 긴급 중지가 감지되어 스트리밍 세션을 즉시 중단했습니다.',
            });
            break;
          }

          if (stopped) {
            stoppedReason = stoppedReason || 'STOPPED';
            break;
          }

          if (idx < steps.length - 1 && step.delayMs > 0) {
            const delayRemain = deadlineMs - Date.now();
            if (delayRemain <= 0) {
              stoppedReason = 'TIMEOUT';
              finishNow({
                ok: false,
                completed: false,
                error: 'TIMEOUT',
                status: 'timeout',
                summary: `제한 시간(${maxSeconds}초)에 도달해 스트리밍 세션을 종료했습니다.`,
              });
              break;
            }
            if (actionLog.length < maxActions) {
              await new Promise(r => setTimeout(r, Math.min(step.delayMs, delayRemain)));
            }
          }
        }

        if (stopped) return;

        sendJson({
          toolResponse: {
            functionResponses: [
              {
                id,
                name,
                response: {
                  output: redactSecrets({
                    ok: stoppedReason === null,
                    executed,
                    total: steps.length,
                    stoppedReason,
                    results: stepResults,
                  }, apiKey),
                },
              },
            ],
          },
        });

        await new Promise(r => setTimeout(r, 80));
        if (!stopped) await captureAndSendFrame();
        return;
      }

      if (actionLog.length >= maxActions) {
        finishNow({
          ok: false,
          completed: false,
          error: 'MAX_ACTIONS_REACHED',
          status: 'max_actions',
          summary: `최대 액션 수(${maxActions}회)에 도달해 스트리밍 세션을 종료했습니다.`,
        });
        return;
      }

      let res;
      if (name === 'wait') {
        const ms = safeArgs.ms;
        await new Promise(r => setTimeout(r, ms));
        res = { ok: true, waitedMs: ms };
      } else {
        res = await trackInFlight(callWorker(name, safeArgs));
      }

      // 실행 인수와 분리해 actionLog에는 재귀 마스킹된 사본만 저장한다.
      actionLog.push(redactSecrets({
        t: Date.now() - startedAt,
        action: name,
        args: safeArgs,
        ok: res?.ok !== false,
        error: res?.error,
      }, apiKey));

      if (res && res.error === 'EMERGENCY_STOPPED') {
        finishNow({
          ok: false,
          completed: false,
          error: 'EMERGENCY_STOPPED',
          status: 'emergency_stopped',
          summary: 'Esc 긴급 중지가 감지되어 스트리밍 세션을 즉시 중단했습니다.',
        });
        return;
      }

      if (stopped) return;

      sendJson({
        toolResponse: {
          functionResponses: [
            {
              id,
              name,
              response: { output: redactSecrets(res || { ok: true }, apiKey) },
            },
          ],
        },
      });

      // 액션 직후 최신 화면 프레임 1장을 바로 밀어넣어 반응 속도 극대화
      await new Promise(r => setTimeout(r, 80));
      if (!stopped) await captureAndSendFrame();
    };

    ws.addEventListener('message', async (ev) => {
      if (stopped) return;
      let msg;
      try {
        const raw = typeof ev.data === 'string'
          ? ev.data
          : (ev.data instanceof Blob ? await ev.data.text() : Buffer.from(ev.data).toString('utf8'));
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.error) {
        finishNow({
          ok: false,
          completed: false,
          error: 'LIVE_API_ERROR',
          status: 'error',
          summary: redactSecrets(msg.error.message || JSON.stringify(msg.error), apiKey),
        });
        return;
      }

      const parts = msg.serverContent?.modelTurn?.parts;
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (p && typeof p.text === 'string' && p.text.trim()) {
            modelTextNotes.push(redactSecrets(p.text.trim(), apiKey));
          }
        }
      }

      const calls = msg.toolCall?.functionCalls;
      if (Array.isArray(calls) && calls.length > 0) {
        clearNudgeTimer();
        turnHadToolCall = true;
        consecutiveEmptyTurns = 0;
        activeToolCallBatches += 1;
        actionQueue = actionQueue.then(async () => {
          try {
            for (const fc of calls) {
              if (stopped) break;
              try {
                await executeToolCall(fc);
              } catch (err) {
                finishNow({
                  ok: false,
                  completed: false,
                  error: 'TOOL_EXEC_ERROR',
                  status: 'error',
                  summary: redactSecrets(err?.message || String(err), apiKey),
                });
                break;
              }
            }
          } finally {
            activeToolCallBatches = Math.max(0, activeToolCallBatches - 1);
          }
        });
      }

      if (msg.serverContent?.turnComplete && !stopped) {
        if (activeToolCallBatches > 0) return;
        if (Date.now() >= deadlineMs || actionLog.length >= maxActions) return;
        if (turnHadToolCall) {
          turnHadToolCall = false;
          consecutiveEmptyTurns = 0;
          scheduleContinuationNudge(nudgeBaseMs);
        } else {
          consecutiveEmptyTurns += 1;
          if (consecutiveEmptyTurns >= maxEmptyTurns) {
            finishNow({
              ok: false,
              completed: false,
              error: 'MAX_EMPTY_TURNS_REACHED',
              status: 'stalled',
              summary: `도구 호출 없이 빈 턴이 ${maxEmptyTurns}회 연속 반복되어 스트리밍 세션을 안전 종료했습니다.`,
            });
            return;
          }
          const backoffMs = Math.min(nudgeBaseMs * 4, nudgeBaseMs * Math.pow(2, consecutiveEmptyTurns - 1));
          scheduleContinuationNudge(backoffMs);
        }
      }
    });

    ws.addEventListener('error', (ev) => {
      finishNow({
        ok: false,
        completed: false,
        error: 'WEBSOCKET_ERROR',
        status: 'error',
        summary: redactSecrets(`WebSocket 오류: ${ev?.message || 'disconnected'}`, apiKey),
      });
    });

    ws.addEventListener('close', (ev) => {
      if (!stopped) {
        // finish_task 호출 없이 연결이 끊긴 비정상 종료는 actionLog가 있어도 실패(completed: false)로 반환한다.
        finishNow({
          ok: false,
          completed: false,
          error: 'WEBSOCKET_CLOSED_UNEXPECTEDLY',
          status: 'disconnected',
          summary: modelTextNotes.slice(-2).join(' ').trim() || `스트리밍 연결이 작업 완료 전 종료되었습니다 (code=${ev.code}).`,
        });
      }
    });

    // 3) 초기 프레임 전송 + 목표 전달 + 주기적 프레임 스트림 시작
    sendShotFrame(firstShot);
    sendJson({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [
              {
                text: `목표: ${trimmedGoal}\n지금 보이는 화면을 기준으로 바로 작업을 시작하고, 끝나면 finish_task를 호출해 주세요.`,
              },
            ],
          },
        ],
        turnComplete: true,
      },
    });

    const intervalMs = Math.max(333, Math.round(1000 / fps));
    frameTimer = setInterval(() => { void captureAndSendFrame(); }, intervalMs);
    const remainingBudgetMs = Math.max(10, deadlineMs - Date.now());
    deadlineTimer = setTimeout(() => {
      finishNow({
        ok: false,
        completed: false,
        error: 'TIMEOUT',
        status: 'timeout',
        summary: `제한 시간(${maxSeconds}초)에 도달해 스트리밍 세션을 종료했습니다.`,
      });
    }, remainingBudgetMs);

    return await donePromise;
  } finally {
    // 최대 단일 액션(drag/wait <= 5000ms) 포함 진행 중 워커 요청이 정착(최대 6초)된 뒤 end_session으로 정리한다.
    await settleInFlight(6000);
    await cleanupSession();
  }
}

module.exports = {
  DEFAULT_STREAMING_MODELS,
  STREAM_TOOL_DECLARATIONS,
  ALLOWED_TOOLS,
  maskApiKey,
  redactSecrets,
  validateToolCall,
  getStreamingGateStatus,
  runStreamingComputerUse,
};
