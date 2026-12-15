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

function maskApiKey(key) {
  const s = typeof key === 'string' ? key.trim() : '';
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function redactSecrets(input, secret) {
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

function sanitizeSecret(text, secret) {
  return redactSecrets(text, secret);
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
    const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
    let settled = false;
    let ws;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws && ws.close(); } catch {}
      reject(new Error(`Gemini Live API 연결 시간 초과 (${model})`));
    }, connectTimeoutMs);

    try {
      ws = new WebSocketImpl(url);
    } catch (err) {
      clearTimeout(timer);
      reject(new Error(redactSecrets(err?.message || String(err), apiKey)));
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

  const shotParams = { format: 'jpeg', maxWidth, quality };
  if (typeof options.monitor === 'number' && Number.isFinite(options.monitor)) shotParams.monitor = options.monitor;
  if (typeof options.hwnd === 'number' && Number.isFinite(options.hwnd)) shotParams.hwnd = options.hwnd;
  if (typeof options.windowTitle === 'string' && options.windowTitle.trim()) shotParams.windowTitle = options.windowTitle.trim();

  const cleanupSession = async () => {
    try {
      if (typeof callEndSession === 'function') {
        await callEndSession();
      } else {
        await callWorker('end_session', {});
      }
    } catch {}
  };

  // 1) 워커 상태 및 초기 프레임 확보
  const statusRes = await callWorker('status', {});
  if (!statusRes || statusRes.ok === false) {
    return {
      ok: false,
      error: statusRes?.error || 'WORKER_UNAVAILABLE',
      message: statusRes?.message || '컴퓨터 사용 워커에 연결할 수 없습니다.',
    };
  }
  if (statusRes.emergencyStopped) {
    return {
      ok: false,
      error: 'EMERGENCY_STOPPED',
      message: 'Esc 긴급 중지 상태입니다. 재개(computer_resume) 후 다시 시도해 주세요.',
    };
  }

  const firstShot = await callWorker('screenshot', shotParams);
  if (!firstShot || firstShot.ok === false || !firstShot.path) {
    await cleanupSession();
    return {
      ok: false,
      error: firstShot?.error || 'SCREENSHOT_FAILED',
      message: firstShot?.message || '초기 화면 캡처에 실패했습니다.',
    };
  }

  try {
    const systemInstruction = buildSystemInstruction(statusRes, firstShot, trimmedGoal);

    // 2) Gemini Live API WebSocket 연결 (설정 모델 우선 + 지원 모델 폴백)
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
      try {
        conn = await connectLiveModel({ apiKey, model: candidate, systemInstruction, WebSocketImpl });
        break;
      } catch (err) {
        connectErrors.push(redactSecrets(err?.message || String(err), apiKey));
      }
    }

    if (!conn) {
      return {
        ok: false,
        error: 'LIVE_API_CONNECT_FAILED',
        message: redactSecrets(`Gemini Live API 연결에 실패했습니다. API Key 유효성과 네트워크를 확인해 주세요. (${connectErrors[0] || 'unknown error'})`, apiKey),
        triedModels: candidates,
      };
    }

    const { ws, model } = conn;
    const startedAt = Date.now();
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
        const shot = await callWorker('screenshot', shotParams);
        if (stopped) return;
        if (shot && shot.ok !== false && shot.path) {
          sendShotFrame(shot);
        } else if (shot && shot.error === 'EMERGENCY_STOPPED') {
          finishNow({
            ok: false,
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

    const finishNow = (result) => {
      if (stopped) return;
      stopped = true;
      if (frameTimer) { clearInterval(frameTimer); frameTimer = null; }
      if (deadlineTimer) { clearTimeout(deadlineTimer); deadlineTimer = null; }
      try { ws.close(); } catch {}
      const rawSummary = result.summary || modelTextNotes.slice(-3).join(' ').trim() || '스트리밍 세션이 종료되었습니다.';
      resolveDone({
        ok: result.ok !== false,
        status: result.status || (result.ok === false ? 'error' : 'completed'),
        error: result.error ? redactSecrets(result.error, apiKey) : undefined,
        summary: redactSecrets(rawSummary, apiKey),
        model,
        elapsedMs: Date.now() - startedAt,
        framesSent: frameCount,
        actionsExecuted: actionLog.length,
        actions: actionLog.slice(-20),
        lastScreenshot: lastShot ? { path: lastShot.path, width: lastShot.imageWidth || lastShot.width, height: lastShot.imageHeight || lastShot.height } : null,
      });
    };

    const executeToolCall = async (fc) => {
      const id = fc.id || `call_${Date.now()}`;
      const name = fc.name;
      const args = (fc.args && typeof fc.args === 'object') ? fc.args : {};

      if (name === 'finish_task') {
        const st = String(args.status || 'completed');
        const summary = String(args.summary || '작업을 완료했습니다.');
        sendJson({
          toolResponse: {
            functionResponses: [{ id, name, response: { output: { ok: true } } }],
          },
        });
        finishNow({
          ok: st !== 'blocked' && st !== 'error',
          status: st,
          summary,
        });
        return;
      }

      if (actionLog.length >= maxActions) {
        finishNow({
          ok: false,
          error: 'MAX_ACTIONS_REACHED',
          status: 'max_actions',
          summary: `최대 액션 수(${maxActions}회)에 도달해 스트리밍 세션을 종료했습니다.`,
        });
        return;
      }

      let res;
      if (name === 'wait') {
        const ms = Math.min(3000, Math.max(50, Number(args.ms) || 300));
        await new Promise(r => setTimeout(r, ms));
        res = { ok: true, waitedMs: ms };
      } else {
        res = await callWorker(name, args);
      }

      actionLog.push({
        t: Date.now() - startedAt,
        action: name,
        args,
        ok: res?.ok !== false,
        error: res?.error ? redactSecrets(res.error, apiKey) : undefined,
      });

      if (res && res.error === 'EMERGENCY_STOPPED') {
        finishNow({
          ok: false,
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
              response: { output: res || { ok: true } },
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
        actionQueue = actionQueue.then(async () => {
          for (const fc of calls) {
            if (stopped) break;
            try {
              await executeToolCall(fc);
            } catch (err) {
              finishNow({
                ok: false,
                error: 'TOOL_EXEC_ERROR',
                status: 'error',
                summary: redactSecrets(err?.message || String(err), apiKey),
              });
              break;
            }
          }
        });
      }
    });

    ws.addEventListener('error', (ev) => {
      finishNow({
        ok: false,
        error: 'WEBSOCKET_ERROR',
        status: 'error',
        summary: redactSecrets(`WebSocket 오류: ${ev?.message || 'disconnected'}`, apiKey),
      });
    });

    ws.addEventListener('close', (ev) => {
      if (!stopped) {
        finishNow({
          ok: actionLog.length > 0,
          status: 'closed',
          summary: modelTextNotes.slice(-2).join(' ').trim() || `스트리밍 연결이 종료되었습니다 (code=${ev.code}).`,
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
    deadlineTimer = setTimeout(() => {
      finishNow({
        ok: false,
        error: 'TIMEOUT',
        status: 'timeout',
        summary: `제한 시간(${maxSeconds}초)에 도달해 스트리밍 세션을 종료했습니다.`,
      });
    }, maxSeconds * 1000);

    return await donePromise;
  } finally {
    // 세션 종료(완료·오류·긴급중지·타임아웃 포함) 시 항상 오버레이·커서를 원상 복구한다.
    await cleanupSession();
  }
}

module.exports = {
  DEFAULT_STREAMING_MODELS,
  STREAM_TOOL_DECLARATIONS,
  maskApiKey,
  redactSecrets,
  getStreamingGateStatus,
  runStreamingComputerUse,
};
