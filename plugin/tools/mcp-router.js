// MCP 多面板路由（proxy 侧纯逻辑，可单测）
//
// 背景：WPS 的文字（wps）/ 表格（et）/ 演示（wpp）/ PDF 组件各自有自己的主面板页面，
// 每个页面都会启动一份 mcp-bridge 并同时向 proxy 长轮询 /mcp/poll。旧实现把调用按 FIFO
// 交给任意一个等待中的 poller，导致 et_* 工具可能落到 Word 面板执行（报“未检测到活动工作簿”）、
// get_host_info 在 et / wps 之间来回跳。
//
// 本模块为每个 bridge 实例记录 host 与最近活跃时间，并据此路由：
//   - 工具定义了明确的 hosts（如 et_* 只适用 ["et"]）：只投递给对应宿主的 poller；
//     没有任何在线宿主匹配时直接返回 503 明确错误，不随机投给别的宿主。
//   - 通配 / 多宿主工具（hosts 含 "*"，如 get_host_info）：投递给最近活跃（activeAt 最大）
//     的在线实例；调用完成后刷新该实例的 activeAt，避免同一轮里来回切换。
//   - 老版本插件（register/poll 不带 instance）保持原 FIFO 兼容行为。
"use strict";

const MCP_CALL_TIMEOUT_MS = 60 * 1000;       // 单次 call 等待结果超时
const MCP_POLL_TIMEOUT_MS = 25 * 1000;       // plugin 长轮询超时（< 30s 避免某些反代关连接）
const MCP_PLUGIN_STALE_MS = 60 * 1000;       // 超过这个时间没注册/轮询就认为实例下线
const MCP_INSTANCE_PRUNE_MS = 2 * 60 * 1000; // 实例最后在线超过这么久就从表里移除

const HOST_LABELS = { wps: "文字", et: "表格", wpp: "演示", pdf: "PDF" };

function normalizeHost(host) {
  const h = String(host || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(HOST_LABELS, h) ? h : "";
}

function normalizeInstance(instance) {
  const s = String(instance || "").trim();
  return s ? s.slice(0, 128) : "";
}

function normalizeHosts(hosts) {
  const arr = Array.isArray(hosts) ? hosts : (hosts ? [hosts] : ["*"]);
  const out = [];
  for (const h of arr) {
    const v = String(h || "").trim().toLowerCase();
    if (v === "*") return ["*"];
    if (v && !out.includes(v)) out.push(v);
  }
  return out.length ? out : ["*"];
}

function isWildcardHosts(hosts) {
  return Array.isArray(hosts) && hosts.includes("*");
}

function defaultSendJson(res, status, body) {
  if (!res || typeof res.writeHead !== "function") return;
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function createMcpRouter(options = {}) {
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const sendJson = typeof options.sendJson === "function" ? options.sendJson : defaultSendJson;

  const state = {
    instances: new Map(), // instance -> { instance, host, activeAt, registeredAt, lastSeenAt, tools }
    legacy: { tools: [], registeredAt: 0 },
    tools: [],            // 合并后的工具清单（供 /mcp/tools 与 hosts 路由用）
    pollers: [],          // { res, instance, host, activeAt, ts }
    queue: [],            // { callId, name, args, target, queuedAt }
    callTargets: new Map() // callId -> { instance, host }
    ,affinity: new Map() // host -> 最近一次成功执行该宿主工具的实例
  };

  function instanceAlive(inst) {
    return !!inst && now() - (inst.lastSeenAt || 0) < MCP_PLUGIN_STALE_MS;
  }

  function legacyAlive() {
    return state.legacy.registeredAt > 0 && now() - state.legacy.registeredAt < MCP_PLUGIN_STALE_MS;
  }

  function aliveInstances() {
    const out = [];
    for (const inst of state.instances.values()) {
      if (instanceAlive(inst)) out.push(inst);
    }
    return out;
  }

  function pluginAlive() {
    if (legacyAlive()) return true;
    for (const inst of state.instances.values()) {
      if (instanceAlive(inst)) return true;
    }
    return false;
  }

  function mostActiveInstance(list) {
    let best = null;
    for (const inst of list || []) {
      if (!best) { best = inst; continue; }
      const a = inst.activeAt || 0;
      const b = best.activeAt || 0;
      if (a > b || (a === b && (inst.lastSeenAt || 0) > (best.lastSeenAt || 0))) best = inst;
    }
    return best;
  }

  function rebuildTools() {
    const byName = new Map();
    const insts = Array.from(state.instances.values())
      .filter((i) => instanceAlive(i) && Array.isArray(i.tools) && i.tools.length > 0)
      .sort((a, b) => (a.registeredAt || 0) - (b.registeredAt || 0));
    for (const inst of insts) {
      for (const t of inst.tools) {
        if (t && t.name) byName.set(t.name, t);
      }
    }
    if (legacyAlive()) {
      for (const t of state.legacy.tools) {
        if (t && t.name) byName.set(t.name, t);
      }
    }
    state.tools = Array.from(byName.values());
  }

  function getTools() {
    return state.tools;
  }

  function findToolHosts(name) {
    const t = state.tools.find((x) => x && x.name === name);
    if (!t) return null;
    return normalizeHosts(t.hosts);
  }

  // 注册（保留接口：POST /mcp/register）
  function register({ tools, instance, host, activeAt } = {}) {
    const ts = now();
    const id = normalizeInstance(instance);
    const hostNorm = normalizeHost(host);
    const activeNum = Number(activeAt);
    const active = Number.isFinite(activeNum) && activeNum > 0 ? activeNum : ts;
    const toolList = Array.isArray(tools) ? tools : [];

    if (!id) {
      // 老版本插件：无实例标识，走兼容路径
      state.legacy.tools = toolList;
      state.legacy.registeredAt = ts;
      rebuildTools();
      return { count: state.tools.length, legacy: true };
    }

    let entry = state.instances.get(id);
    if (!entry) {
      entry = {
        instance: id,
        host: hostNorm || "unknown",
        activeAt: active,
        registeredAt: ts,
        lastSeenAt: ts,
        tools: toolList
      };
      state.instances.set(id, entry);
    } else {
      if (hostNorm) entry.host = hostNorm;
      entry.registeredAt = ts;
      entry.lastSeenAt = ts;
      if (active > (entry.activeAt || 0)) entry.activeAt = active;
      entry.tools = toolList;
    }
    // 同一实例已挂起的 poller 同步最新 host / activeAt
    for (const p of state.pollers) {
      if (p.instance !== id) continue;
      if (entry.host && entry.host !== "unknown") p.host = entry.host;
      p.activeAt = entry.activeAt;
    }
    rebuildTools();
    return { count: state.tools.length, legacy: false };
  }

  function pollerMatchesTarget(poller, target) {
    if (!target) return false;
    if (target.mode === "legacy") return !poller.instance;
    if (!poller.instance) return false; // 指向具体宿主/实例的调用不投给老版本无身份 poller
    if (target.mode === "instance") {
      if (poller.instance === target.instance) return true;
      // 目标实例已经下线时，通配调用可由当前最活跃的在线实例接手
      if (target.allowReassign && isWildcardHosts(target.hosts)) {
        const best = mostActiveInstance(aliveInstances());
        return !!best && poller.instance === best.instance;
      }
      return false;
    }
    if (target.mode === "host") {
      return !!poller.host && target.hosts.includes(poller.host);
    }
    return false;
  }

  function pollerActiveAt(poller) {
    const inst = poller.instance ? state.instances.get(poller.instance) : null;
    return inst ? (inst.activeAt || 0) : (poller.activeAt || 0);
  }

  function dropPoller(res) {
    const i = state.pollers.findIndex((p) => p.res === res);
    if (i >= 0) state.pollers.splice(i, 1);
  }

  function pickPollerForTarget(target) {
    // 先剔除已断开/已结束的 poller
    state.pollers = state.pollers.filter((p) => !(p.res && (p.res.writableEnded || p.res.destroyed)));
    let best = null;
    for (const p of state.pollers) {
      if (!pollerMatchesTarget(p, target)) continue;
      if (!best) { best = p; continue; }
      if (target.mode === "legacy") break; // 老路径保持 FIFO
      const pa = pollerActiveAt(p);
      const ba = pollerActiveAt(best);
      if (pa > ba || (pa === ba && p.ts < best.ts)) best = p;
    }
    if (best) dropPoller(best.res);
    return best;
  }

  function rememberTarget(callId, instance, host) {
    state.callTargets.set(callId, { instance: instance || "", host: host || "" });
  }

  function claimQueuedFor(poller) {
    for (let i = 0; i < state.queue.length; i += 1) {
      const q = state.queue[i];
      if (!pollerMatchesTarget(poller, q.target)) continue;
      state.queue.splice(i, 1);
      rememberTarget(q.callId, poller.instance, poller.host);
      return { callId: q.callId, name: q.name, args: q.args || {} };
    }
    return null;
  }

  // 长轮询（GET /mcp/poll）：有匹配的排队调用立即投递，否则挂起等待 dispatch
  function poll({ res, instance, host, activeAt } = {}) {
    const ts = now();
    const id = normalizeInstance(instance);
    const hostNorm = normalizeHost(host);
    const activeNum = Number(activeAt);
    const active = Number.isFinite(activeNum) && activeNum > 0 ? activeNum : 0;
    let poller;
    if (id) {
      let entry = state.instances.get(id);
      if (!entry) {
        // 轮询早于注册到达（proxy 刚重启等）：先建占位实例，注册到达后补 tools
        entry = {
          instance: id,
          host: hostNorm || "unknown",
          activeAt: active || ts,
          registeredAt: 0,
          lastSeenAt: ts,
          tools: []
        };
        state.instances.set(id, entry);
      } else {
        entry.lastSeenAt = ts;
        if (hostNorm && (!entry.host || entry.host === "unknown")) entry.host = hostNorm;
        if (active > (entry.activeAt || 0)) entry.activeAt = active;
      }
      poller = { res, instance: id, host: entry.host, activeAt: entry.activeAt, ts };
    } else {
      poller = { res, instance: "", host: "", activeAt: ts, ts };
    }
    const claimed = claimQueuedFor(poller);
    if (claimed) {
      try { sendJson(res, 200, { ok: true, call: claimed }); } catch (e) {}
      return { delivered: true };
    }
    state.pollers.push(poller);
    return { delivered: false };
  }

  // 决定一个工具调用该由谁执行；无可用宿主时给出明确错误
  function resolveTarget(name) {
    const hosts = findToolHosts(name);
    const wildcard = !hosts || isWildcardHosts(hosts);
    const alive = aliveInstances();

    if (!wildcard) {
      const matching = alive.filter((i) => hosts.includes(i.host));
      if (matching.length > 0) {
        // 连续调用（例如 get_host_info 后紧跟 et_read_range）必须保持在同一
        // 面板，否则多个同宿主面板会把活动工作簿状态互相串掉。
        for (const host of hosts) {
          const affinity = state.affinity.get(host);
          const id = affinity && typeof affinity === "object" ? affinity.instance : affinity;
          if (id && matching.some((i) => i.instance === id)) {
            return { ok: true, target: { mode: "instance", instance: id, hosts } };
          }
        }
        return { ok: true, target: { mode: "host", hosts } };
      }
      if (legacyAlive()) {
        return { ok: true, target: { mode: "legacy", hosts } };
      }
      const labels = hosts.map((h) => `${HOST_LABELS[h] || h}（${h}）`).join(" / ");
      return {
        ok: false,
        status: 503,
        error: `当前没有在线的 WPS ${labels} 面板。请在对应组件中打开文小舟面板并确认已开启 MCP 服务。`
      };
    }

    if (alive.length > 0) {
      const byId = new Map(alive.map((i) => [i.instance, i]));
      let recent = null;
      for (const affinity of state.affinity.values()) {
        const id = affinity && typeof affinity === "object" ? affinity.instance : affinity;
        const at = affinity && typeof affinity === "object" ? affinity.at || 0 : 0;
        const inst = byId.get(id);
        if (inst && (!recent || at > recent.at)) recent = { inst, at };
      }
      if (recent) {
        return { ok: true, target: { mode: "instance", instance: recent.inst.instance, hosts: ["*"], allowReassign: true } };
      }
      const best = mostActiveInstance(alive);
      return { ok: true, target: { mode: "instance", instance: best.instance, hosts: ["*"], allowReassign: true } };
    }
    if (legacyAlive()) {
      return { ok: true, target: { mode: "legacy", hosts: ["*"] } };
    }
    return { ok: false, status: 503, error: "WPS plugin 未连接（请确认 WPS 已打开且插件开启了 MCP 服务）" };
  }

  // 投递（POST /mcp/call 已把 pending 挂好后调用）
  function dispatch(call, target) {
    const payload = { callId: call.callId, name: call.name, args: call.args || {} };
    const poller = pickPollerForTarget(target);
    if (poller) {
      rememberTarget(call.callId, poller.instance, poller.host || (target.hosts && target.hosts[0]) || "");
      try { sendJson(poller.res, 200, { ok: true, call: payload }); } catch (e) {}
      return { delivered: true, queued: false };
    }
    state.queue.push({
      callId: call.callId,
      name: call.name,
      args: call.args || {},
      target,
      queuedAt: now()
    });
    return { delivered: false, queued: true };
  }

  // 结果回传（POST /mcp/result）：记录执行实例为最近活跃，后续通配工具优先回到它
  function result(callId) {
    const target = state.callTargets.get(callId);
    if (!target) return;
    state.callTargets.delete(callId);
    if (!target.instance) return;
    if (target.host) state.affinity.set(target.host, { instance: target.instance, at: now() });
    const inst = state.instances.get(target.instance);
    if (inst) inst.activeAt = Math.max(inst.activeAt || 0, now());
  }

  // 调用超时/取消：从队列与目标表里清掉
  function cancelCall(callId) {
    const idx = state.queue.findIndex((q) => q.callId === callId);
    if (idx >= 0) state.queue.splice(idx, 1);
    state.callTargets.delete(callId);
  }

  // 周期 GC：返回需要回写空响应的超时 poller
  function gc() {
    const ts = now();
    const expired = [];
    state.pollers = state.pollers.filter((p) => {
      if (p.res && (p.res.writableEnded || p.res.destroyed)) return false;
      if (ts - (p.ts || 0) > MCP_POLL_TIMEOUT_MS) {
        expired.push(p.res);
        return false;
      }
      return true;
    });
    for (const [id, inst] of state.instances) {
      if (ts - (inst.lastSeenAt || 0) > MCP_INSTANCE_PRUNE_MS) {
        state.instances.delete(id);
      }
    }
    rebuildTools();
    state.queue = state.queue.filter((q) => ts - (q.queuedAt || 0) <= MCP_CALL_TIMEOUT_MS);
    return expired;
  }

  function status() {
    const alive = aliveInstances();
    const best = mostActiveInstance(alive);
    const registeredTimes = alive.map((i) => i.registeredAt || 0).concat(legacyAlive() ? [state.legacy.registeredAt] : []);
    const registeredAt = registeredTimes.length ? Math.max(...registeredTimes) : 0;
    return {
      pluginAlive: pluginAlive(),
      toolCount: state.tools.length,
      registeredAt: registeredAt || null,
      activeHost: best ? best.host : null,
      hosts: alive.map((i) => i.host),
      instances: alive.map((i) => ({
        instance: i.instance,
        host: i.host,
        activeAt: i.activeAt || 0,
        toolCount: Array.isArray(i.tools) ? i.tools.length : 0
      }))
    };
  }

  return {
    register,
    poll,
    resolveTarget,
    dispatch,
    result,
    cancelCall,
    dropPoller,
    gc,
    status,
    pluginAlive,
    getTools,
    // 测试/调试用
    _state: state
  };
}

module.exports = {
  MCP_CALL_TIMEOUT_MS,
  MCP_POLL_TIMEOUT_MS,
  MCP_PLUGIN_STALE_MS,
  MCP_INSTANCE_PRUNE_MS,
  HOST_LABELS,
  normalizeHost,
  normalizeInstance,
  normalizeHosts,
  isWildcardHosts,
  createMcpRouter
};
