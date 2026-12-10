(() => {
  'use strict';
  if (location.origin !== 'https://pan.xunlei.com') return;
  // Read the pure signing graph already loaded by the official page. Never
  // execute bundle text or pin module numbers, function names, salts or versions.
  const quoted = '"(?:[^"\\\\]|\\\\.)*"';
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let status = {stage:'waiting', chunks:0, modules:0, steps:0};
  window.__versadownXunleiSigningStatus = () => ({...status});
  function bodyOf(source, name) {
    const match = new RegExp('function\\s+' + escape(name) + '\\(\\w+\\)\\{').exec(source);
    if (!match) return null;
    let depth = 1, quote = '', escaped = false;
    const start = match.index + match[0].length;
    for (let index = start; index < source.length; index++) {
      const char = source[index];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) return source.slice(start, index);
    }
    return null;
  }
  window.__versadownXunleiSigningSalts = () => {
    try {
      const chunks = window.webpackJsonp;
      status = {stage:'chunks', chunks:Array.isArray(chunks)?chunks.length:0, modules:0, steps:0};
      if (!Array.isArray(chunks)) return [];
      const modules = new Map();
      for (const chunk of chunks) for (const [id, factory] of Object.entries(chunk?.[1] || {})) {
        if (typeof factory === 'function') modules.set(id, Function.prototype.toString.call(factory));
      }
      let entry = '';
      status.modules = modules.size;
      status.stage = 'config';
      for (const source of modules.values()) {
        const config = /"pan\.xunlei\.com":\{([^{}]+)\}/.exec(source)?.[1];
        if (config && /clientId:"Xqp0kJBXWhwaTpB6"/.test(config)
          && /packageName:"pan\.xunlei\.com"/.test(config) && /algVersion:"1"/.test(config)) {
          entry = /funName:"(pub\w+)"/.exec(config)?.[1] || '';
          break;
        }
      }
      if (!entry) return [];
      status.stage = 'graph';
      const exports = new Map();
      for (const [id, source] of modules) {
        for (const match of source.matchAll(/\.d\(\w+,"(pub\w+)",\(function\(\)\{return ([\w$]+)\}\)\)/g)) {
          exports.set(id + ':' + match[1], { source, name: match[2] });
        }
      }
      const first = [...exports.keys()].find(key => key.endsWith(':' + entry));
      const seen = new Set();
      function walk(key) {
        if (!key || seen.has(key) || seen.size >= 64) throw Error('unsupported signing graph');
        seen.add(key);
        const definition = exports.get(key);
        const body = definition && bodyOf(definition.source, definition.name);
        if (!body) throw Error('missing signing node');
        const head = new RegExp('^var (\\w+)=(\\w+)\\(\\d+\\),(\\w+)=(' + quoted + ');').exec(body);
        if (!head) throw Error('unsupported signing node');
        const salt = JSON.parse(head[4]), tail = body.slice(head[0].length);
        const condition = /^return("[^"]*")!==("[^"]*")\?/.exec(tail)
          || /^if\(("[^"]*")!==("[^"]*")\)\{/.exec(tail);
        if (!condition) throw Error('unsupported signing condition');
        if (JSON.parse(condition[1]) === JSON.parse(condition[2])) {
          if (/(?:\}:|\}return |:)[a-zA-Z_$][\w$]*;?$/.test(tail)) return [];
          throw Error('unsupported signing terminal');
        }
        // An empty suffix still performs MD5(input); it is a real signing
        // step, not a missing node or the terminal branch above.
        if (salt.length > 256 || salt === 'undefined') throw Error('invalid signing salt');
        const next = new RegExp(escape(head[2]) + '\\((\\d+)\\)\\.(pub\\w+)').exec(tail);
        // Official nodes either directly call the next node or choose its
        // nonempty digest before an alternate. Rust must obtain a provider-
        // accepted ticket before any recovered candidate graph can be saved.
        if (!next || !tail.includes(head[1] + '(')) throw Error('missing signing edge');
        return [salt, ...walk(next[1] + ':' + next[2])];
      }
      const salts = walk(first);
      status.stage = 'ready';
      status.steps = salts.length;
      return salts.length > 0 && salts.length <= 64 ? salts : [];
    } catch { return []; }
  };
})();
