// @bun
// src/build-info/bun.ts
var MIN_BUN = "1.4.3";
function bunTooOld(version, path) {
  return Bun.semver.order(version, MIN_BUN) < 0 ? `cc-smart-dev-kit needs Bun \u2265 ${MIN_BUN}; this is ${version} (${path}).` : null;
}

// src/build-info/names.ts
var MARKETPLACE = "cc-smart-dev-kit";
var PLUGIN = "cc-smart-dev-kit";
var PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
var COMMAND = "cc-smart-dev-kit";

// src/gateway/paths.ts
import { homedir } from "os";
import { join } from "path";

// src/machine/host.ts
var TEST_HOST_VAR = "CC_SMART_DEV_KIT_TEST_HOST";
function hostPlatform(env = process.env) {
  const text = env[TEST_HOST_VAR];
  if (!text)
    return process.platform;
  const given = JSON.parse(text);
  return given.platform ?? process.platform;
}

// src/gateway/paths.ts
function homeDir(env = process.env) {
  if (env.HOME)
    return env.HOME;
  if (hostPlatform(env) === "win32" && env.USERPROFILE)
    return env.USERPROFILE;
  return homedir();
}
function routerPaths(env = process.env) {
  const home = homeDir(env);
  return {
    home,
    gatewayConfigFile: join(home, ".config", "cc-smart-dev-kit", "gateway.json"),
    gatewayStateFile: join(home, ".local", "state", "cc-smart-dev-kit", "gateway-state.json"),
    safetyChecksFile: join(home, ".local", "state", "cc-smart-dev-kit", "safety-checks.json"),
    historyDbFile: join(home, ".local", "state", "cc-smart-dev-kit", "history.db")
  };
}

// src/gateway/router.ts
import { mkdirSync as mkdirSync4, readFileSync as readFileSync3 } from "fs";
import { dirname as dirname3 } from "path";

// src/setup/write.ts
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "fs";
import { basename, dirname, join as join2, resolve } from "path";

// src/setup/file-mode.ts
import { chmodSync, fchmodSync } from "fs";
function keepsModes(platform = hostPlatform()) {
  return platform !== "win32";
}
function setFileMode(fileOrFd, mode, platform = hostPlatform()) {
  try {
    if (typeof fileOrFd === "number")
      fchmodSync(fileOrFd, mode);
    else
      chmodSync(fileOrFd, mode);
  } catch (error) {
    if (keepsModes(platform))
      throw error;
  }
}
function isOwnerOnly(mode, platform = hostPlatform()) {
  return platform === "win32" || (mode & 63) === 0;
}

// src/setup/write.ts
var RENAME_RETRY_MS = [10, 20, 40, 80, 160, 320];
var RENAME_HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
function writeTemp(file, content, mode) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const temp = join2(dir, `.${basename(file)}.cc-smart-dev-kit-tmp-${process.pid}-${crypto.randomUUID()}`);
  try {
    const fd = openSync(temp, "wx", mode);
    try {
      writeFileSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    setFileMode(temp, mode);
  } catch (error) {
    removeAfterFailure(temp);
    throw error;
  }
  return temp;
}
function removeAfterFailure(path) {
  try {
    rmSync(path, { force: true });
  } catch {}
}
function renameWaits(platform = process.platform) {
  return platform === "win32" ? RENAME_RETRY_MS : [];
}
function targetHeld(error) {
  return RENAME_HELD.has(error.code ?? "");
}
function retryByTimer(write, settle, platform) {
  const attempt = (waits) => {
    try {
      write();
    } catch (error) {
      const [wait, ...rest] = waits;
      if (wait !== undefined && targetHeld(error))
        setTimeout(attempt, wait, rest);
      else
        settle({ error });
      return;
    }
    settle();
  };
  attempt(renameWaits(platform));
}
function renameOver(from, to, facts, beforeRename) {
  const rename = facts.rename ?? renameSync;
  const waits = facts.retry === false ? [] : renameWaits(facts.platform);
  for (const wait of waits) {
    try {
      beforeRename?.();
      rename(from, to);
      return;
    } catch (error) {
      if (!targetHeld(error))
        throw error;
      Bun.sleepSync(wait);
    }
  }
  beforeRename?.();
  rename(from, to);
}
function atomicWrite(file, content, mode, beforeRename, facts = {}) {
  const temp = writeTemp(file, content, mode);
  try {
    renameOver(temp, file, facts, beforeRename);
  } catch (error) {
    removeAfterFailure(temp);
    throw error;
  }
}

// src/gateway/config.ts
import { createHash } from "crypto";
import { mkdirSync as mkdirSync3, statSync as statSync3 } from "fs";

// node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function joinValues(array, separator = "|") {
  return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}

class Cached {
  constructor(getter) {
    this._getter = getter;
    this._value = undefined;
  }
  get value() {
    const getter = this._getter;
    if (getter !== undefined) {
      this._value = getter();
      this._getter = undefined;
    }
    return this._value;
  }
}
function cached(getter) {
  return new Cached(getter);
}
function nullish(input) {
  return input === null || input === undefined;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function rawShape(def) {
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
  return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
  Object.defineProperty(target, key, {
    get() {
      const value = getter();
      assignProp(this, key, value);
      return value;
    },
    enumerable: true,
    configurable: true
  });
}
function putProp(target, key, value) {
  if (key in target)
    assignProp(target, key, value);
  else
    target[key] = value;
}
function mirrorShape(target, source, keys, wrap) {
  const raw = sourceShape(source);
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(raw, key);
    if (!desc.enumerable)
      continue;
    if (desc.get) {
      deferProp(target, key, () => {
        const value = source._zod.def.shape[key];
        return wrap ? wrap(value, key) : value;
      });
    } else
      putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
  }
}
function mirrorProps(target, source) {
  for (const key of Reflect.ownKeys(source)) {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    if (!desc.enumerable)
      continue;
    if (desc.get)
      deferProp(target, key, () => source[key]);
    else
      putProp(target, key, desc.value);
  }
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === undefined)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
var propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== undefined) {
    if (params?.error !== undefined)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function stringifyPrimitive(value) {
  if (typeof value === "bigint")
    return value.toString() + "n";
  if (typeof value === "string")
    return `"${value}"`;
  return `${value}`;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin !== undefined && shape[k]._zod.optout === "optional";
  });
}
var NUMBER_FORMAT_RANGES = /* @__PURE__ */ (() => ({
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-340282346638528860000000000000000000000, 340282346638528860000000000000000000000],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
var BIGINT_FORMAT_RANGES = {
  int64: [/* @__PURE__ */ BigInt("-9223372036854775808"), /* @__PURE__ */ BigInt("9223372036854775807")],
  uint64: [/* @__PURE__ */ BigInt(0), /* @__PURE__ */ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const newShape = {};
  mirrorShape(newShape, schema, maskedKeys(schema, mask));
  return clone(schema, mergeDefs(currDef, { shape: newShape, checks: [] }));
}
function maskedKeys(schema, mask) {
  const raw = sourceShape(schema);
  const keys = [];
  for (const key of Reflect.ownKeys(mask)) {
    if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) {
      throw new Error(`Unrecognized key: "${String(key)}"`);
    }
    if (mask[key])
      keys.push(key);
  }
  return keys;
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const omitted = new Set(maskedKeys(schema, mask));
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
  return clone(schema, mergeDefs(currDef, { shape: newShape, checks: [] }));
}
function extend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = sourceShape(schema);
    for (const key of Reflect.ownKeys(shape)) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== undefined) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
  mirrorProps(newShape, shape);
  return newShape;
}
function safeExtend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
  if (!b?._zod?.def) {
    throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
  }
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const newShape = {};
  mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
  mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
  const def = mergeDefs(a._zod.def, {
    shape: newShape,
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class, schema, mask, name = "partial") {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
  }
  const selected = mask ? new Set(maskedKeys(schema, mask)) : undefined;
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({ type: "optional", innerType: value })));
  return clone(schema, mergeDefs(schema._zod.def, { shape: newShape, checks: [] }));
}
function required(Class, schema, mask) {
  const selected = mask ? new Set(maskedKeys(schema, mask)) : undefined;
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({ type: "nonoptional", innerType: value }));
  return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a;
    (_a = iss).path ?? (_a.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function sizeCaps(defChecks) {
  const caps = [];
  for (const ch of defChecks ?? []) {
    const d = ch._zod.def;
    if (!/_(length|size)$|_equals$/.test(d.check))
      break;
    const max = d.maximum ?? d.length ?? d.size;
    if (max >= 0)
      caps.push([max, ch]);
  }
  return caps;
}
function attachSchema(issues, start, inst) {
  var _a;
  for (let i = start;i < issues.length; i++) {
    (_a = issues[i]).schema ?? (_a.schema = inst);
  }
}
function finalizeIssue(iss, ctx, config) {
  var _a;
  const traits = iss.inst?._zod?.traits;
  if (traits?.has("$ZodType")) {
    if (traits.has("$ZodCheck"))
      (_a = iss).schema ?? (_a.schema = iss.inst);
    else
      iss.schema = iss.inst;
  }
  const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : undefined;
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
  const full = {};
  for (const k of Object.keys(iss)) {
    if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__")
      continue;
    full[k] = iss[k];
  }
  full.path ?? (full.path = []);
  full.message = message;
  if (ctx?.reportInput) {
    full.input = iss.input;
  }
  return full;
}
var highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
  const units = str.length;
  if (!highSurrogate.test(str))
    return units;
  let count = units;
  for (let i = 0;i < units - 1; i++) {
    if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
      count--;
      i++;
    }
  }
  return count;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function parsedType(data) {
  const t = typeof data;
  switch (t) {
    case "number": {
      return Number.isNaN(data) ? "nan" : "number";
    }
    case "object": {
      if (data === null) {
        return "null";
      }
      if (Array.isArray(data)) {
        return "array";
      }
      const obj = data;
      if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) {
        return obj.constructor.name;
      }
    }
  }
  return t;
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}
function members(proto, table) {
  for (const key in table) {
    const desc = Object.getOwnPropertyDescriptor(table, key);
    if (desc.get)
      Object.defineProperty(proto, key, { ...desc, enumerable: false });
    else
      defineBound(proto, key, desc.value);
  }
}
function own(inst, key, value, enumerable = true) {
  Object.defineProperty(inst, key, { configurable: true, writable: true, enumerable, value });
  return value;
}
function hide(inst, key, value) {
  return own(inst, key, value, false);
}
function derived(computes, table) {
  for (const key in computes) {
    const compute = computes[key];
    Object.defineProperty(table, key, {
      configurable: true,
      enumerable: true,
      get() {
        return own(this, key, compute(this));
      },
      set(value) {
        own(this, key, value);
      }
    });
  }
  return table;
}
function defineBound(proto, key, fn) {
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      return this == null ? fn : own(this, key, fn.bind(this));
    },
    set(value) {
      own(this, key, value);
    }
  });
}
function claim(inst, sentinel) {
  const proto = Object.getPrototypeOf(inst);
  return sentinel in proto ? undefined : proto;
}
var installing;
var broke = false;
var breaker = {
  configurable: true,
  get() {
    broke = true;
    return;
  }
};
function defineLazyInternal(inst, key, compute) {
  const proto = Object.getPrototypeOf(inst._zod);
  if (key in proto && installing !== inst._zod) {
    installing = undefined;
    return;
  }
  installing = inst._zod;
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      Object.defineProperty(this, key, breaker);
      const outer = broke;
      broke = false;
      try {
        const value = compute(this);
        if (broke)
          delete this[key];
        else
          Object.defineProperty(this, key, { configurable: true, writable: true, value });
        broke = broke || outer;
        return value;
      } catch (err) {
        delete this[key];
        broke = broke || outer;
        throw err;
      }
    },
    set(value) {
      Object.defineProperty(this, key, { configurable: true, writable: true, value });
    }
  });
}
function installLazyProp(inst, key, make, enumerable) {
  const proto = claim(inst, key);
  if (!proto)
    return;
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      const desc = { configurable: true, writable: true, enumerable, value: undefined };
      Object.defineProperty(this, key, desc);
      desc.value = make(this);
      Object.defineProperty(this, key, desc);
      return desc.value;
    },
    set(value) {
      Object.defineProperty(this, key, { configurable: true, writable: true, enumerable, value });
    }
  });
}
var CONSTANT_CATCH = "~constantCatch";
function constantCatch(value) {
  const fn = () => value;
  fn[CONSTANT_CATCH] = true;
  return fn;
}

// node_modules/zod/v4/core/core.js
var _a;
var _zodDesc = { value: undefined, enumerable: false };
var _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
  const E = _E;
  if (E) {
    const saved = E.stackTraceLimit;
    if (typeof saved === "number") {
      try {
        E.stackTraceLimit = 0;
      } catch {
        _E = null;
        return new Definition;
      }
      try {
        return new Definition;
      } finally {
        E.stackTraceLimit = saved;
      }
    }
  }
  return new Definition;
}
function $constructor(name, initializer, proto, params) {
  const zodProto = {};
  function Internals(def) {
    this.def = def;
    this.constr = _;
    this.traits = new Set;
  }
  Internals.prototype = zodProto;
  const protoMembers = proto;
  const initialized = protoMembers && new WeakSet;
  function init(inst, def) {
    if (!inst._zod) {
      _zodDesc.value = new Internals(def);
      try {
        Object.defineProperty(inst, "_zod", _zodDesc);
      } finally {
        _zodDesc.value = undefined;
      }
    } else if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer(inst, def);
    if (initialized) {
      const own = Object.getPrototypeOf(inst);
      const ctorProto = inst._zod.constr.prototype;
      let up = own;
      while (up && up !== ctorProto)
        up = Object.getPrototypeOf(up);
      const target = up ?? own;
      if (!initialized.has(target)) {
        initialized.add(target);
        members(target, protoMembers);
      }
    }
    const proto = _.prototype;
    for (const k in proto) {
      if (!Object.prototype.hasOwnProperty.call(proto, k))
        continue;
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;

  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    const inst = params?.Parent ? newError(Definition) : this;
    init(inst, def);
    const deferred = inst._zod.deferred;
    if (deferred) {
      for (const fn of deferred) {
        fn();
      }
      inst._zod.deferred = undefined;
    }
    const pp = globalThis.__zod_globalConfig?.postProcessor;
    if (pp)
      pp(inst);
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}

class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a = globalThis).__zod_globalConfig ?? (_a.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  if (newConfig)
    Object.assign(globalConfig, newConfig);
  return globalConfig;
}
// node_modules/zod/v4/core/errors.js
function _getMessage() {
  const internals = this._zod;
  internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
  return internals.message;
}
function _setMessage(value) {
  this._zod.message = value;
}
var _messageDesc = {
  get: _getMessage,
  set: _setMessage,
  enumerable: true,
  configurable: true
};
var _issuesDesc = { value: undefined, enumerable: false };
var _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
var initializer = (inst, def) => {
  inst.name = "$ZodError";
  _issuesDesc.value = def;
  Object.defineProperty(inst, "issues", _issuesDesc);
  _issuesDesc.value = undefined;
  Object.defineProperty(inst, "message", _messageDesc);
  const proto = Object.getPrototypeOf(inst);
  if (!_installedToString.has(proto)) {
    _installedToString.add(proto);
    Object.defineProperty(proto, "toString", {
      configurable: true,
      enumerable: false,
      get() {
        const value = () => this.message;
        Object.defineProperty(this, "toString", { value, configurable: true, writable: true });
        return value;
      },
      set(value) {
        Object.defineProperty(this, "toString", { value, configurable: true, writable: true });
      }
    });
  }
};
var $ZodError = $constructor("$ZodError", initializer);
var $ZodRealError = $constructor("$ZodError", initializer, undefined, {
  Parent: Error
});
function node(obj, key, make) {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) {
    if (key === "__proto__") {
      Object.defineProperty(obj, key, { value: make(), writable: true, enumerable: true, configurable: true });
    } else {
      obj[key] = make();
    }
  }
  return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error.issues) {
    if (sub.path.length > 0) {
      node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error, mapper = (issue) => issue.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error, path = []) => {
    for (const issue of error.issues) {
      if (issue.code === "invalid_union" && issue.errors.length) {
        issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
      } else if (issue.code === "invalid_key") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else if (issue.code === "invalid_element") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else {
        const fullpath = [...path, ...issue.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (el === "_errors") {
              if (terminal)
                curr._errors.push(mapper(issue));
              i++;
              continue;
            }
            if (!Object.prototype.hasOwnProperty.call(curr, el)) {
              Object.defineProperty(curr, el, {
                value: { _errors: [] },
                enumerable: true,
                writable: true,
                configurable: true
              });
            }
            const node = curr[el];
            if (terminal) {
              node._errors.push(mapper(issue));
            }
            curr = node;
            i++;
          }
        }
      }
    }
  };
  processError(error);
  return fieldErrors;
}
function toDotPath(_path) {
  const segs = [];
  const path = _path.map((seg) => typeof seg === "object" ? seg.key : seg);
  for (const seg of path) {
    if (typeof seg === "number")
      segs.push(`[${seg}]`);
    else if (typeof seg === "symbol")
      segs.push(`[${JSON.stringify(String(seg))}]`);
    else if (/[^\w$]/.test(seg))
      segs.push(`[${JSON.stringify(seg)}]`);
    else {
      if (segs.length)
        segs.push(".");
      segs.push(seg);
    }
  }
  return segs.join("");
}
function prettifyError(error) {
  const lines = [];
  const issues = [...error.issues].sort((a, b) => (a.path ?? []).length - (b.path ?? []).length);
  for (const issue of issues) {
    lines.push(`\u2716 ${issue.message}`);
    if (issue.path?.length)
      lines.push(`  \u2192 at ${toDotPath(issue.path)}`);
  }
  return lines.join(`
`);
}

// node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
  return { callee: params?.callee ?? callee, Err: params?.Err };
}
var _parse = (_Err) => {
  const fn = (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
    const result = schema._zod.run({ value, issues: [] }, ctx);
    if (result instanceof Promise) {
      throw new $ZodAsyncError;
    }
    if (result.issues.length) {
      const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
      captureStackTrace(e, _params?.callee ?? fn);
      throw e;
    }
    return result.value;
  };
  return fn;
};
var _parseAsync = (_Err) => {
  const fn = async (schema, value, _ctx, params) => {
    const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
    let result = schema._zod.run({ value, issues: [] }, ctx);
    if (result instanceof Promise)
      result = await result;
    if (result.issues.length) {
      const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
      captureStackTrace(e, params?.callee ?? fn);
      throw e;
    }
    return result.value;
  };
  return fn;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length ? failure(_Err, result.issues, ctx) : { success: true, data: result.value };
};
function failure(Err, issues, ctx) {
  let error;
  return {
    success: false,
    get error() {
      if (!error) {
        error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
        issues = undefined;
        ctx = undefined;
      }
      return error;
    },
    set error(e) {
      error = e;
      issues = undefined;
      ctx = undefined;
    }
  };
}
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? failure(_Err, result.issues, ctx) : { success: true, data: result.value };
};
var COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
var COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
var validate = (schema, value, _ctx) => {
  const validator = schema._zod.bag.validator;
  if (validator !== undefined) {
    if (validator(value) !== COMPILE_INVALID)
      return true;
    if (validator.definite === true && _ctx === undefined)
      return false;
  }
  return validateFallback(schema, value, _ctx);
};
function validateFallback(schema, value, _ctx) {
  const ctx = _ctx ? { ..._ctx, async: false, abortEarly: true } : { async: false, abortEarly: true };
  const fallbackRun = schema._zod.bag.fallbackRun;
  let result;
  if (fallbackRun) {
    ctx[COMPILE_FALLBACK] = true;
    result = fallbackRun({ value, issues: [] }, ctx);
  } else {
    result = schema._zod.run({ value, issues: [] }, ctx);
  }
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length === 0;
}
var validateAsync = async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true, abortEarly: true } : { async: true, abortEarly: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length === 0;
};
var _encode = (_Err) => {
  const parse = _parse(_Err);
  const fn = (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
    return parse(schema, value, ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _decode = (_Err) => {
  const parse = _parse(_Err);
  const fn = (schema, value, _ctx, _params) => {
    return parse(schema, value, _ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _encodeAsync = (_Err) => {
  const parseAsync = _parseAsync(_Err);
  const fn = async (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
    return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _decodeAsync = (_Err) => {
  const parseAsync = _parseAsync(_Err);
  const fn = async (schema, value, _ctx, _params) => {
    return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/zod/v4/core/regexes.js
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
  return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
var uuid = (version) => {
  if (!version)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
var email = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
  return new RegExp(_emoji, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
function anchor(source) {
  return new RegExp(`^${source}$`);
}
var date = /* @__PURE__ */ anchor(dateSource);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
  const opts = ["Z"];
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const qualified = `${timeSource({ precision: args.precision, seconds: true })}(?:${opts.join("|")})`;
  const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var anyString = /^[\s\S]{0,}$/;
var integer = /^-?\d+$/;
var number = /^-?\d+(?:\.\d+)?$/;
var boolean = /^(?:true|false)$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;

// node_modules/zod/v4/core/checks.js
var $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a = inst._zod).onattach ?? (_a.onattach = []);
});
var _whenHasLength = (payload) => {
  const val = payload.value;
  return !nullish(val) && val.length !== undefined;
};
var numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
var $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin: numericOriginMap[typeof payload.value] ?? origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin: numericOriginMap[typeof payload.value] ?? origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units > def.maximum ? codePointLength(input) : units;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a, _b;
  $ZodCheck.init(inst, def);
  if (def.pattern)
    (_a = inst._zod).check ?? (_a.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});

// node_modules/zod/v4/core/doc.js
class Doc {
  constructor(args = [], closed = {}) {
    this.content = [];
    this.indent = 0;
    this.args = args;
    this.closed = closed;
  }
  indented(fn) {
    this.indent += 1;
    try {
      fn(this);
    } finally {
      this.indent -= 1;
    }
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split(`
`).filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const content = this?.content ?? [``];
    const factory = new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {
${content.join(`
`)}
};`);
    return factory(...Object.values(this.closed));
  }
}

// node_modules/zod/v4/core/versions.js
var version = {
  major: 4,
  minor: 6,
  patch: 7
};

// node_modules/zod/v4/core/schemas.js
var $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const defChecks = inst._zod.def.checks;
  const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks, ctx) => {
      if (payload.memo)
        return payload;
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError;
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            attachSchema(payload.issues, currLen, inst);
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          attachSchema(payload.issues, currLen, inst);
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary) => {
            return handleCanaryResult(canary, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return result.then((result) => runChecks(result, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
}, {
  get "~standard"() {
    return hide(this, "~standard", standardProps(this));
  },
  set "~standard"(value) {
    own(this, "~standard", value);
  }
});
var toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync2(inst, value) {
  const ctx = { async: true };
  return toStandardResult(await inst._zod.run({ value, issues: [] }, ctx), ctx);
}
function standardProps(inst) {
  return {
    validate: (value) => {
      const ctx = { async: false };
      try {
        const r = inst._zod.run({ value, issues: [] }, ctx);
        if (!(r instanceof Promise))
          return toStandardResult(r, ctx);
      } catch (_) {}
      return validateAsync2(inst, value);
    },
    vendor: "zod",
    version: 1
  };
}
var $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = def.pattern ?? anyString;
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_) {}
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
var $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
var $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === undefined)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid(v));
  } else
    def.pattern ?? (def.pattern = uuid());
  $ZodStringFormat.init(inst, def);
});
var $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
var URL_BAD_FORMAT = 1;
var URL_UNPARSEABLE = 2;
function canParseURL(input) {
  try {
    if (typeof URL !== "undefined" && typeof URL.canParse === "function")
      return URL.canParse(input);
    new URL(input);
    return true;
  } catch {
    return false;
  }
}
function validateURL(trimmed, def) {
  if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) {
    return canParseURL(trimmed) || URL_UNPARSEABLE;
  }
  return parseURLObject(trimmed, def);
}
function parseURLObject(trimmed, def) {
  if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) {
    return URL_BAD_FORMAT;
  }
  try {
    if (typeof URL !== "undefined") {
      const URLStatic = URL;
      if (typeof URLStatic.parse === "function")
        return URLStatic.parse(trimmed) ?? URL_UNPARSEABLE;
    }
    return new URL(trimmed);
  } catch {
    return URL_UNPARSEABLE;
  }
}
var asciiTabOrNewline = /[\t\n\r]/g;
function stripTabAndNewline(value) {
  return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
  hostname.lastIndex = 0;
  return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
  protocol.lastIndex = 0;
  return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
var $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      const url = validateURL(trimmed, def);
      if (url === URL_BAD_FORMAT) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid URL format",
          input: payload.value,
          inst,
          continue: !def.abort
        });
        return;
      }
      if (url === URL_UNPARSEABLE) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          input: payload.value,
          inst,
          continue: !def.abort
        });
        return;
      }
      if (url === true) {
        payload.value = stripTabAndNewline(trimmed);
        return;
      }
      if (def.hostname && !urlHostnameOk(url, def.hostname)) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid hostname",
          pattern: def.hostname.source,
          input: payload.value,
          inst,
          continue: !def.abort
        });
      }
      if (def.protocol && !urlProtocolOk(url, def.protocol)) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid protocol",
          pattern: def.protocol.source,
          input: payload.value,
          inst,
          continue: !def.abort
        });
      }
      payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  if (def.length !== undefined && (!Number.isInteger(def.length) || def.length < 1))
    throw new Error(`Invalid nanoid length: ${def.length}`);
  def.pattern ?? (def.pattern = def.length === undefined ? nanoid : nanoidOfLength(def.length));
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
var $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
var $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date);
  $ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration);
  $ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
});
var ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
  if (!ipv6Alphabet.test(value))
    return false;
  return canParseURL(`http://[${value}]`);
}
var $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (!isValidIPv6(payload.value)) {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
  const parts = value.split("/");
  if (parts.length !== 2)
    return false;
  const [address, prefix] = parts;
  if (!prefix)
    return false;
  const prefixNum = Number(prefix);
  if (`${prefixNum}` !== prefix)
    return false;
  if (prefixNum < 0 || prefixNum > 128)
    return false;
  return isValidIPv6(address);
}
var $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (!isValidCIDRv6(payload.value)) {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
var base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
var $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64Charset);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
  if (!base64urlCharset.test(data))
    return false;
  const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return isValidBase64(padded);
}
var $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64urlCharset);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
var $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = number;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : undefined : undefined;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
var $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
var $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
function capSize(inst, size) {
  const caps = sizeCaps(inst._zod.def.checks);
  if (!caps.length)
    return;
  const cap = Math.min(...caps.map((c) => c[0]));
  const parse = inst._zod.parse;
  inst._zod.parse = (payload, ctx) => {
    const n = size(payload.value);
    if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
      for (const [max, ch] of sizeCaps(inst._zod.def.checks)) {
        if (n > max && ch._zod.def.when(payload)) {
          const start = payload.issues.length;
          ch._zod.check(payload);
          payload.issues[start].continue = false;
          attachSchema(payload.issues, start, inst);
          return payload;
        }
      }
    }
    return parse(payload, ctx);
  };
}
var arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
var $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
    const proms = [];
    const abortEarly = ctx?.abortEarly;
    for (let i = 0;i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result) => handleArrayResult(result, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
        if (abortEarly && result.issues.length !== 0 && aborted(result))
          break;
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
  capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
  const isPresent = key in input;
  const isOptionalOut = optout === "optional";
  if (!isPresent && isOptionalOut && optin === "optional") {
    return;
  }
  if (result.issues.length) {
    if (optin !== undefined && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && optin === undefined) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: undefined,
        path: [key]
      });
    }
    return;
  }
  if (result.value === undefined) {
    if (isPresent || optin === "defaulted" && !isOptionalOut) {
      final.value[key] = undefined;
    }
  } else {
    final.value[key] = result.value;
  }
}
var NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  const ownSymbols = Object.getOwnPropertySymbols(def.shape);
  const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
  const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
  for (const k of allKeys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    allKeys,
    symbolKeys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t = _catchall.def.type;
  const optin = _catchall.optin;
  const optout = _catchall.optout;
  let seen = 0;
  for (const key in input) {
    if (abortEarly && payload.issues.length !== seen) {
      if (aborted(payload, seen))
        break;
      seen = payload.issues.length;
    }
    if (keySet.has(key))
      continue;
    if (key === "__proto__") {
      if (t === "never")
        unrecognized.push(key);
      continue;
    }
    if (t === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx);
    if (r instanceof Promise) {
      proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
    } else {
      handlePropertyResult(r, payload, key, input, optin, optout);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst,
      continue: true
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
var $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  const sh = desc?.get ? desc.get.raw : def.shape ?? {};
  if (sh) {
    const get = () => {
      const newSh = { ...sh };
      Object.defineProperty(def, "shape", { value: newSh });
      get.raw = newSh;
      return newSh;
    };
    get.raw = sh;
    Object.defineProperty(def, "shape", { get });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazyInternal(inst, "propValues", (zod) => {
    const shape = zod.def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        if (!Object.prototype.hasOwnProperty.call(propValues, key)) {
          assignProp(propValues, key, new Set);
        }
        for (const v of field.values)
          propValues[key].add(v);
        if (field.optin !== undefined)
          propValues[key].add(undefined);
      }
    }
    return propValues;
  });
  const isObject2 = isObject;
  const catchall = def.catchall;
  let value;
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
    const proms = [];
    const shape = value.shape;
    const abortEarly = ctx?.abortEarly;
    let seen = payload.issues.length;
    for (const key of value.allKeys) {
      if (abortEarly && payload.issues.length !== seen) {
        if (aborted(payload, seen))
          break;
        seen = payload.issues.length;
      }
      if (key === "__proto__")
        continue;
      const el = shape[key];
      const optin = el._zod.optin;
      const optout = el._zod.optout;
      const r = el._zod.run({ value: input[key], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
      } else {
        handlePropertyResult(r, payload, key, input, optin, optout);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
  };
});
var $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const memo = globalConfig.memoizer;
  const generateFastpass = (shape) => {
    const normalized = _normalized.value;
    const syms = normalized.symbolKeys;
    const doc = new Doc(["payload", "ctx"], { shape, inst, memo, syms });
    const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
    doc.write(`const input = payload.value;`);
    const ids = Object.create(null);
    let counter = 0;
    for (const key of normalized.allKeys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
    for (const key of normalized.allKeys) {
      if (key === "__proto__")
        continue;
      const id = ids[key];
      const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
      const isPresent = `${k} in input`;
      const schema = shape[key];
      const optin = schema?._zod?.optin;
      const isOptionalIn = optin !== undefined;
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(k)};`);
      if (isOptionalIn && isOptionalOut) {
        const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
        doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
        if (optin === "defaulted") {
          doc.write(`newResult[${k}] = ${id}.value;`);
        } else {
          doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
        }
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    return doc.compile();
  };
  let fastpass;
  const isObject2 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval2 = allowsEval;
  const fastEnabled = jit && allowsEval2.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
    }
    return superParse(payload, ctx);
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
var $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== undefined) ? "optional" : undefined);
  defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : undefined);
  defineLazyInternal(inst, "values", (zod) => {
    if (zod.def.options.every((o) => o._zod.values)) {
      return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return;
  });
  defineLazyInternal(inst, "pattern", (zod) => {
    if (zod.def.options.every((o) => o._zod.pattern)) {
      const patterns = zod.def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results) => {
      return handleUnionResults(results, payload, inst, ctx);
    });
  };
});
var $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left, right]) => {
        return handleIntersectionResults(payload, left, right);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    if (Object.prototype.hasOwnProperty.call(newObj, "__proto__"))
      delete newObj.__proto__;
    for (const key of sharedKeys) {
      if (key === "__proto__")
        continue;
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0;index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = new Map;
  let unrecIssue;
  const keyIssues = new Map;
  const collect = (iss, side) => {
    let keys;
    if (iss.code === "unrecognized_keys" && !iss.path?.length) {
      unrecIssue ?? (unrecIssue = iss);
      keys = iss.keys;
    } else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
      const k = String(iss.path[0]);
      if (!keyIssues.has(k))
        keyIssues.set(k, iss);
      keys = [k];
    } else {
      return false;
    }
    for (const k of keys) {
      if (!unrecKeys.has(k))
        unrecKeys.set(k, {});
      unrecKeys.get(k)[side] = true;
    }
    return true;
  };
  for (const iss of left.issues) {
    if (!collect(iss, "l"))
      result.issues.push(iss);
  }
  for (const iss of right.issues) {
    if (!collect(iss, "r"))
      result.issues.push(iss);
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length) {
    const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
    if (aggregated.length)
      result.issues.push({ ...unrecIssue, keys: aggregated });
    for (const k of bothKeys) {
      if (!aggregated.includes(k) && keyIssues.has(k))
        result.issues.push(keyIssues.get(k));
    }
  }
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    if (aborted(result))
      return result;
    throw new Error(`Unmergable intersection. Error path: ` + `${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
var $ZodRecord = /* @__PURE__ */ $constructor("$ZodRecord", (inst, def) => {
  $ZodType.init(inst, def);
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isPlainObject(input)) {
      payload.issues.push({
        expected: "record",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    const values = def.keyType._zod.values;
    if (values && !def.partial) {
      payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
      const recordKeys = new Set;
      for (const key of values) {
        if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
          recordKeys.add(typeof key === "number" ? key.toString() : key);
          if (key === "__proto__")
            continue;
          const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
          if (keyResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (keyResult.issues.length) {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
            continue;
          }
          const outKey = keyResult.value;
          if (outKey === "__proto__")
            continue;
          const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
          if (result instanceof Promise) {
            proms.push(result.then((result) => {
              if (result.issues.length) {
                payload.issues.push(...prefixIssues(key, result.issues));
              }
              payload.value[outKey] = result.value;
            }));
          } else {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }
        }
      }
      let unrecognized;
      for (const key in input) {
        if (!recordKeys.has(key)) {
          if (def.mode === "loose") {
            if (key === "__proto__")
              continue;
            payload.value[key] = input[key];
          } else {
            unrecognized = unrecognized ?? [];
            unrecognized.push(key);
          }
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized,
          continue: true
        });
      }
    } else {
      payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
      let unrecognized;
      for (const key of Reflect.ownKeys(input)) {
        if (key === "__proto__")
          continue;
        if (!Object.prototype.propertyIsEnumerable.call(input, key))
          continue;
        let keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
        if (keyResult instanceof Promise) {
          throw new Error("Async schemas not supported in object keys currently");
        }
        const checkNumericKey = typeof key === "string" && number.test(key) && keyResult.issues.length;
        if (checkNumericKey) {
          const retryResult = def.keyType._zod.run({ value: Number(key), issues: [] }, ctx);
          if (retryResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (retryResult.issues.length === 0) {
            keyResult = retryResult;
          }
        }
        if (keyResult.issues.length) {
          if (def.mode === "loose") {
            payload.value[key] = input[key];
          } else if (values) {
            unrecognized = unrecognized ?? [];
            unrecognized.push(key);
          } else {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
          }
          continue;
        }
        const outKey = keyResult.value;
        if (outKey === "__proto__")
          continue;
        const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((result) => {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }));
        } else {
          if (result.issues.length) {
            payload.issues.push(...prefixIssues(key, result.issues));
          }
          payload.value[outKey] = result.value;
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized,
          continue: true
        });
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
var $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  defineLazyInternal(inst, "pattern", (zod) => {
    const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
    return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
  });
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodLiteral = /* @__PURE__ */ $constructor("$ZodLiteral", (inst, def) => {
  $ZodType.init(inst, def);
  const values = new Set(def.values);
  inst._zod.values = values;
  defineLazyInternal(inst, "pattern", (zod) => {
    const vals = zod.def.values;
    return new RegExp(vals.length ? `^(${vals.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$` : "^[^\\s\\S]$");
  });
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (values.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values: def.values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  globalConfig.memoizer?.guard(inst);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output) => {
        payload.value = output;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError;
    }
    payload.value = _out;
    return payload;
  };
});
function handleOptionalResult(payload, result) {
  payload.value = result.issues.length ? undefined : result.value;
  return payload;
}
var $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
  inst._zod.optout = "optional";
  defineLazyInternal(inst, "values", (zod) => {
    const values = zod.def.innerType._zod.values;
    return values ? new Set([...values, undefined]) : undefined;
  });
  defineLazyInternal(inst, "pattern", (zod) => {
    const pattern = zod.def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === undefined) {
      if (def.innerType._zod.optin !== "defaulted")
        return payload;
      const result = def.innerType._zod.run({ value: payload.value, issues: [] }, ctx);
      if (result instanceof Promise)
        return result.then((result) => handleOptionalResult(payload, result));
      return handleOptionalResult(payload, result);
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
  defineLazyInternal(inst, "pattern", (zod) => {
    const pattern = zod.def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : undefined;
  });
  defineLazyInternal(inst, "values", (zod) => {
    return zod.def.innerType._zod.values ? new Set([...zod.def.innerType._zod.values, null]) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "defaulted";
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleDefaultResult(result, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === undefined) {
    payload.value = def.defaultValue;
  }
  return payload;
}
var $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "defaulted";
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => {
    const v = zod.def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== undefined)) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleNonOptionalResult(result, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === undefined) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
function handleCatchResult(payload, result, def, ctx) {
  if (!result.issues.length) {
    payload.value = result.value;
    if (result.memo)
      payload.memo = true;
    return payload;
  }
  payload.value = def.catchValue({
    ...result,
    value: payload.value,
    error: {
      issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
    },
    input: payload.value
  });
  return payload;
}
var $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run({ value: payload.value, issues: [] }, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleCatchResult(payload, result, def, ctx));
    }
    return handleCatchResult(payload, result, def, ctx);
  };
});
var $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
  defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
  defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right) => handlePipeResult(right, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left) => handlePipeResult(left, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues }, ctx);
}
var $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  if (!payload.memo)
    payload.value = Object.freeze(payload.value);
  return payload;
}
var $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r) => handleRefineResult(r, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      path: [...inst._zod.def.path ?? []],
      continue: !inst._zod.def.abort
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
// node_modules/zod/v4/core/memoizer.js
class $ZodCyclicError extends Error {
  constructor() {
    super(`Cannot parse a reference cycle that closes through a transform`);
    this.name = "ZodCyclicError";
  }
}
var STATE = "~memo";
var NO_ISSUES = [];
function isRef(value) {
  return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
  return issues.map((iss) => iss.path ? { ...iss, path: iss.path.slice() } : { ...iss });
}
var recursive = /* @__PURE__ */ new WeakMap;
var NONE = 0;
var ASSUMED = 1;
var PROVEN = 2;
function isRecursive(inst, stack, resolve) {
  const cached = recursive.get(inst);
  if (cached !== undefined)
    return cached ? PROVEN : NONE;
  if (stack.has(inst))
    return PROVEN;
  stack.add(inst);
  let result = NONE;
  const check = (child) => {
    if (result !== PROVEN && child?._zod) {
      const answer = isRecursive(child, stack, resolve);
      if (answer > result)
        result = answer;
    }
  };
  const shape = (sh, spread) => {
    let answer = NONE;
    for (const key of Reflect.ownKeys(sh)) {
      const desc = Object.getOwnPropertyDescriptor(sh, key);
      if (spread && !desc.enumerable)
        continue;
      const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
      if (child > answer)
        answer = child;
    }
    return answer;
  };
  const merge = (answer) => {
    if (answer > result)
      result = answer;
  };
  const def = inst._zod.def;
  const kind = def.type;
  switch (kind) {
    case "object": {
      const raw = rawShape(def);
      merge(raw ? shape(raw, true) : ASSUMED);
      check(def.catchall);
      break;
    }
    case "array":
      check(def.element);
      break;
    case "tuple":
      for (const el of def.items)
        check(el);
      check(def.rest);
      break;
    case "record":
    case "map":
      check(def.keyType);
      check(def.valueType);
      break;
    case "set":
      check(def.valueType);
      break;
    case "union":
      for (const el of def.options)
        check(el);
      break;
    case "intersection":
      check(def.left);
      check(def.right);
      break;
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
    case "nonoptional":
    case "promise":
    case "success":
      check(def.innerType);
      break;
    case "pipe":
      check(def.in);
      check(def.out);
      break;
    case "function":
      check(def.input);
      check(def.output);
      break;
    case "lazy": {
      const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : undefined);
      merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
      break;
    }
    case "template_literal":
    case "string":
    case "number":
    case "int":
    case "boolean":
    case "bigint":
    case "symbol":
    case "undefined":
    case "null":
    case "void":
    case "never":
    case "any":
    case "unknown":
    case "date":
    case "nan":
    case "enum":
    case "literal":
    case "file":
    case "transform":
    case "custom":
      break;
    default: {
      for (const key in def) {
        const desc = Object.getOwnPropertyDescriptor(def, key);
        if (!desc || desc.get)
          continue;
        const value = desc.value;
        if (!value || typeof value !== "object")
          continue;
        if (value._zod)
          check(value);
        else if (Array.isArray(value))
          for (const el of value)
            check(el);
      }
    }
  }
  stack.delete(inst);
  return settle(inst, result);
}
function settle(inst, answer) {
  if (answer !== ASSUMED)
    recursive.set(inst, answer === PROVEN);
  return answer;
}
function bucketFor(state, inst) {
  let bucket = state.buckets.get(inst);
  if (!bucket) {
    bucket = new WeakMap;
    state.buckets.set(inst, bucket);
  }
  return bucket;
}
var handoff;
var open = [];
var memo = {
  alloc(_inst, payload, empty) {
    const bucket = handoff;
    if (!bucket)
      return empty;
    handoff = undefined;
    const entry = { value: empty, issues: null };
    bucket.set(payload.value, entry);
    open.push(entry);
    return empty;
  },
  guard(inst) {
    var _a;
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred.push(() => {
      const base = inst._zod.parse;
      const wrapped = (payload, ctx) => {
        if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value))
          throw new $ZodCyclicError;
        return base(payload, ctx);
      };
      inst._zod.parse = wrapped;
      if (inst._zod.run === base)
        inst._zod.run = wrapped;
    });
  },
  attach(inst) {
    var _a;
    let isRecursiveInst;
    let rechecked = false;
    let lastCtx;
    let lastBucket;
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred.push(() => {
      const base = inst._zod.parse;
      const wrapped = (payload, ctx) => {
        if (isRecursiveInst === undefined) {
          const walked = isRecursive(inst, new Set, false);
          if (walked === NONE) {
            inst._zod.parse = base;
            if (inst._zod.run === wrapped)
              inst._zod.run = base;
            return base(payload, ctx);
          }
          if (walked === PROVEN || rechecked)
            isRecursiveInst = true;
          else
            rechecked = true;
        }
        const input = payload.value;
        if (!isRef(input))
          return base(payload, ctx);
        let state = ctx[STATE];
        if (!state) {
          state = { buckets: new WeakMap, backEdges: undefined };
          ctx[STATE] = state;
        }
        let bucket;
        if (lastCtx === ctx) {
          bucket = lastBucket;
        } else {
          bucket = bucketFor(state, inst);
          lastCtx = ctx;
          lastBucket = bucket;
        }
        const hit = bucket.get(input);
        if (hit) {
          payload.value = hit.value;
          if (hit.issues) {
            if (hit.issues.length)
              payload.issues.push(...cloneIssues(hit.issues));
          } else {
            payload.memo = true;
            state.backEdges ?? (state.backEdges = new WeakSet);
            state.backEdges.add(hit.value);
          }
          return payload;
        }
        handoff = bucket;
        const depth = open.length;
        const result = base(payload, ctx);
        handoff = undefined;
        const entry = open.length > depth ? open.pop() : undefined;
        if (result instanceof Promise) {
          return result.then((r) => {
            if (entry)
              entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
            return r;
          });
        }
        if (entry)
          entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
        return result;
      };
      inst._zod.parse = wrapped;
      if (inst._zod.run === base)
        inst._zod.run = wrapped;
    });
  }
};
function memoizer() {
  return memo;
}
function isBackEdge(ctx, value) {
  const backEdges = ctx[STATE]?.backEdges;
  return backEdges !== undefined && isRef(value) && backEdges.has(value);
}
// node_modules/zod/v4/locales/en.js
var error = () => {
  const Sizable = {
    string: { unit: "characters", verb: "to have" },
    file: { unit: "bytes", verb: "to have" },
    array: { unit: "items", verb: "to have" },
    set: { unit: "items", verb: "to have" },
    map: { unit: "entries", verb: "to have" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "email address",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datetime",
    date: "ISO date",
    time: "ISO time",
    duration: "ISO duration",
    ipv4: "IPv4 address",
    ipv6: "IPv6 address",
    mac: "MAC address",
    cidrv4: "IPv4 range",
    cidrv6: "IPv6 range",
    base64: "base64-encoded string",
    base64url: "base64url-encoded string",
    json_string: "JSON string",
    e164: "E.164 number",
    currency_code: "currency code",
    credit_card: "credit card number",
    iban: "IBAN",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  function getTypeName(type, input) {
    if (type === "number" && typeof input === "number" && !Number.isFinite(input)) {
      return String(input);
    }
    return TypeDictionary[type] ?? type;
  }
  return (issue) => {
    switch (issue.code) {
      case "invalid_type": {
        const expected = getTypeName(issue.expected);
        const receivedType = parsedType(issue.input);
        const received = getTypeName(receivedType, issue.input);
        return `Invalid input: expected ${expected}, received ${received}`;
      }
      case "invalid_value":
        if (issue.values.length === 1)
          return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
        return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
      case "too_big": {
        const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
        const sizing = getSizing(issue.origin);
        if (sizing)
          return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
        return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
        const sizing = getSizing(issue.origin);
        if (sizing) {
          return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
        }
        return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue;
        if (_issue.format === "starts_with") {
          return `Invalid string: must start with "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Invalid string: must end with "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Invalid string: must include "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Invalid string: must match pattern ${_issue.pattern}`;
        return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
      }
      case "not_multiple_of":
        return `Invalid number: must be a multiple of ${issue.divisor}`;
      case "unrecognized_keys":
        return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
      case "invalid_key":
        return `Invalid key in ${issue.origin}`;
      case "invalid_union":
        if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) {
          const opts = issue.options.map((o) => `'${o}'`).join(" | ");
          return `Invalid discriminator value. Expected ${opts}`;
        }
        if (issue.inclusive === false) {
          return "Invalid input: more than one option matched";
        }
        return "Invalid input";
      case "invalid_element":
        return `Invalid value in ${issue.origin}`;
      default:
        return `Invalid input`;
    }
  };
};
function en_default() {
  return {
    localeError: error()
  };
}
// node_modules/zod/v4/core/registries.js
var _a2;
class $ZodRegistry {
  constructor() {
    this._map = new WeakMap;
    this._idmap = new Map;
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = new WeakMap;
    this._idmap = new Map;
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : undefined;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry;
}
(_a2 = globalThis).__zod_globalRegistry ?? (_a2.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
  if (def.checks)
    def.checks = [...def.checks];
  return def;
}
function _string(Class, params) {
  return new Class(snapshotChecks({ type: "string", ...normalizeParams(params) }));
}
function _email(Class, params) {
  return new Class({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _guid(Class, params) {
  return new Class({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuid(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuidv4(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
function _uuidv6(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
function _uuidv7(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
function _url(Class, params) {
  return new Class({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _emoji2(Class, params) {
  return new Class({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _nanoid(Class, params) {
  return new Class({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid(Class, params) {
  return new Class({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid2(Class, params) {
  return new Class({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ulid(Class, params) {
  return new Class({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _xid(Class, params) {
  return new Class({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ksuid(Class, params) {
  return new Class({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv4(Class, params) {
  return new Class({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv6(Class, params) {
  return new Class({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv4(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv6(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64(Class, params) {
  return new Class({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64url(Class, params) {
  return new Class({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _e164(Class, params) {
  return new Class({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _jwt(Class, params) {
  return new Class({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _isoDateTime(Class, params) {
  return new Class({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDate(Class, params) {
  return new Class({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _isoTime(Class, params) {
  return new Class({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDuration(Class, params) {
  return new Class({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _number(Class, params) {
  return new Class(snapshotChecks({ type: "number", checks: [], ...normalizeParams(params) }));
}
function _int(Class, params) {
  return new Class({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
function _boolean(Class, params) {
  return new Class({
    type: "boolean",
    ...normalizeParams(params)
  });
}
function _unknown(Class) {
  return new Class({
    type: "unknown"
  });
}
function _never(Class, params) {
  return new Class({
    type: "never",
    ...normalizeParams(params)
  });
}
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
function _normalize(form) {
  return _overwrite((input) => input.normalize(form));
}
function _trim() {
  return _overwrite((input) => input.trim());
}
function _toLowerCase() {
  return _overwrite((input) => input.toLowerCase());
}
function _toUpperCase() {
  return _overwrite((input) => input.toUpperCase());
}
function _slugify() {
  return _overwrite((input) => slugify(input));
}
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    ...normalizeParams(params)
  });
}
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
function _superRefine(fn, params) {
  const ch = _check((payload) => {
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, ch._zod.def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        if (!("input" in _issue))
          _issue.input = payload.value;
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
// node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
  for (const source of sources) {
    for (const key of Reflect.ownKeys(source)) {
      if (Object.prototype.propertyIsEnumerable.call(source, key)) {
        assignProp(target, key, source[key]);
      }
    }
  }
  return target;
}
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {}),
    io: params?.io ?? "output",
    counter: 0,
    seen: new Map,
    sharedDefsExtractedFor: undefined,
    sharedEmitDoneFor: undefined,
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    intersections: [],
    deferred: [],
    external: params?.external ?? undefined
  };
}
function handleUnrepresentable(schema, ctx, json, params, message) {
  const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({ zodSchema: schema, path: params.path, message }) : ctx.unrepresentable;
  if (result === "any")
    return false;
  if (result === undefined || result === "throw")
    throw new Error(message);
  Object.assign(json, result);
  return true;
}
function processSchema(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: undefined, path: _params.path };
  ctx.seen.set(schema, result);
  ctx.sharedDefsExtractedFor = undefined;
  ctx.sharedEmitDoneFor = undefined;
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      processSchema(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx.metadataRegistry.get(schema);
  if (meta)
    assignProps(result.schema, meta);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a = result.schema).default ?? (_a.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function encodeJSONPointerSegment(segment) {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external)
    return;
  const idToSchema = new Map;
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id) => id);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}` };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    if (entry[1] === root && !entry[1].schema.id) {
      return { ref: uriPrefix };
    }
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + encodeJSONPointerSegment(defId) };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema = seen.schema;
    for (const key in schema) {
      delete schema[key];
    }
    schema.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error("Cycle detected: " + `#/${seen.cycle?.join("/")}/<root>` + '\n\nSet the `cycles` parameter to `"ref"` to resolve cyclical schemas with defs.');
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
      }
    }
  }
  if (ctx.external)
    ctx.sharedDefsExtractedFor = ctx.external;
}
function compactTypeUnion(schema) {
  const options = schema.anyOf;
  if (!Array.isArray(options) || options.length === 0 || schema.type !== undefined)
    return;
  const types = [];
  for (const option of options) {
    if (!option || typeof option !== "object")
      return;
    compactTypeUnion(option);
    const keys = Object.keys(option);
    if (keys.length !== 1 || keys[0] !== "type")
      return;
    const type = option.type;
    for (const member of Array.isArray(type) ? type : [type]) {
      if (typeof member !== "string")
        return;
      if (!types.includes(member))
        types.push(member);
    }
  }
  delete schema.anyOf;
  schema.type = types.length === 1 ? types[0] : types;
}
var FOLDABLE_KEYS = new Set(["type", "properties", "required", "additionalProperties"]);
var UNION_KEYS = ["oneOf", "anyOf"];
function undeclaredConstraint(member) {
  const extra = member.additionalProperties;
  if (extra === undefined || extra === false || typeof extra !== "object" || extra === null)
    return null;
  return Object.keys(extra).length ? extra : null;
}
function foldObjects(members) {
  const objects = [];
  for (const member of members) {
    if (typeof member !== "object" || member.type !== "object")
      return null;
    for (const key in member) {
      if (!FOLDABLE_KEYS.has(key))
        return null;
    }
    objects.push(member);
  }
  const properties = {};
  const required = new Set;
  for (const object of objects) {
    for (const key in object.properties) {
      if (Object.prototype.hasOwnProperty.call(properties, key))
        continue;
      const parts = [];
      for (const other of objects) {
        const part = other.properties?.[key] ?? undeclaredConstraint(other);
        if (part === null || part === undefined)
          continue;
        if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part)))
          parts.push(part);
      }
      const merged = parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts };
      assignProp(properties, key, merged);
    }
    for (const key of object.required ?? [])
      required.add(key);
  }
  const folded = { type: "object", properties };
  if (required.size)
    folded.required = [...required];
  if (objects.every((object) => object.additionalProperties === false)) {
    folded.additionalProperties = false;
  } else {
    const constraints = [];
    for (const object of objects) {
      const constraint = undeclaredConstraint(object);
      if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint)))
        constraints.push(constraint);
    }
    if (constraints.length === 1)
      folded.additionalProperties = constraints[0];
    else if (constraints.length > 1)
      folded.additionalProperties = { allOf: constraints };
  }
  return folded;
}
function foldIntersection(json) {
  const allOf = json.allOf;
  if (!Array.isArray(allOf) || allOf.length < 2)
    return;
  for (const key of FOLDABLE_KEYS)
    if (key in json)
      return;
  const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
  let folded = null;
  if (!unions.length) {
    folded = foldObjects(allOf);
  } else {
    const union = unions[0];
    const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
    if (Object.keys(union).length !== 1)
      return;
    const rest = allOf.filter((m) => m !== union);
    const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
    if (branches.some((b) => !b))
      return;
    folded = { [keyword]: branches };
  }
  if (!folded)
    return;
  delete json.allOf;
  assignProps(json, folded);
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema = seen.def ?? seen.schema;
    const _cached = { ...schema };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema.allOf = schema.allOf ?? [];
        schema.allOf.push(refSchema);
      } else {
        assignProps(schema, refSchema);
      }
      assignProps(schema, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema,
      path: seen.path ?? []
    });
  };
  if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
    for (const entry of [...ctx.seen.entries()].reverse()) {
      flattenRef(entry[0]);
    }
    if (ctx.target !== "openapi-3.0") {
      for (const entry of ctx.seen.entries()) {
        compactTypeUnion(entry[1].def ?? entry[1].schema);
      }
    }
    for (const rewrite of ctx.deferred)
      rewrite();
    if (ctx.intersections.length) {
      const carriers = new Map;
      for (const seen of ctx.seen.values()) {
        for (const json of [seen.schema, seen.def]) {
          const allOf = json?.allOf;
          if (!Array.isArray(allOf))
            continue;
          const existing = carriers.get(allOf);
          if (existing)
            existing.push(json);
          else
            carriers.set(allOf, [json]);
        }
      }
      for (const allOf of ctx.intersections) {
        for (const json of carriers.get(allOf) ?? [])
          foldIntersection(json);
      }
    }
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") {}
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== undefined && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.def && seen.defId) {
        if (seen.def.id === seen.defId)
          delete seen.def.id;
        assignProp(defs, seen.defId, seen.def);
      }
    }
  }
  if (ctx.external)
    ctx.sharedEmitDoneFor = ctx.external;
  if (ctx.external) {} else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: new Set };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  processSchema(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  processSchema(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
// node_modules/zod/v4/core/json-schema-processors.js
var narrowMin = (agg, key, value) => {
  if (agg[key] === undefined || value > agg[key])
    agg[key] = value;
};
var narrowMax = (agg, key, value) => {
  if (agg[key] === undefined || value < agg[key])
    agg[key] = value;
};
var narrowBoth = (agg, value) => {
  narrowMin(agg, "minimum", value);
  narrowMax(agg, "maximum", value);
};
var addDivisor = (agg, value) => {
  agg.multipleOf ?? (agg.multipleOf = []);
  if (!agg.multipleOf.includes(value))
    agg.multipleOf.push(value);
};
var addPattern = (agg, pattern) => {
  agg.patterns ?? (agg.patterns = new Set);
  agg.patterns.add(pattern);
};
var intersectMime = (agg, mime) => {
  agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
var setFormat = (agg, format) => {
  agg.format = format;
  if (format.includes("int"))
    agg.isInt = true;
};
var minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
var maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
var formatContributor = (ranges) => (agg, def) => {
  setFormat(agg, def.format);
  const [minimum, maximum] = ranges[def.format];
  narrowMin(agg, "minimum", minimum);
  narrowMax(agg, "maximum", maximum);
};
var contributors = {
  greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
  less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
  multiple_of: (agg, def) => addDivisor(agg, def.value),
  number_format: formatContributor(NUMBER_FORMAT_RANGES),
  bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
  min_length: minContributor,
  max_length: maxContributor,
  length_equals: (agg, def) => narrowBoth(agg, def.length),
  min_size: minContributor,
  max_size: maxContributor,
  size_equals: (agg, def) => narrowBoth(agg, def.size),
  string_format: (agg, def) => {
    setFormat(agg, def.format);
    if (def.pattern)
      addPattern(agg, def.pattern);
    if (def.format === "base64" || def.format === "base64url")
      agg.contentEncoding = def.format;
    if (def.local || def.precision === -1)
      agg.laxFormat = true;
  },
  mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
  const agg = {};
  const def = schema._zod.def;
  const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
  for (const ch of list)
    contributors[ch._zod.def.check]?.(agg, ch._zod.def);
  const bag = schema._zod.bag;
  if (bag.minimum !== undefined)
    narrowMin(agg, "minimum", bag.minimum);
  if (bag.exclusiveMinimum !== undefined)
    narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
  if (bag.maximum !== undefined)
    narrowMax(agg, "maximum", bag.maximum);
  if (bag.exclusiveMaximum !== undefined)
    narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
  if (bag.multipleOf !== undefined)
    addDivisor(agg, bag.multipleOf);
  if (bag.format !== undefined) {
    agg.format ?? (agg.format = bag.format);
    if (bag.format.includes("int"))
      agg.isInt = true;
  }
  if (bag.mime)
    intersectMime(agg, bag.mime);
  for (const pattern of bag.patterns ?? [])
    addPattern(agg, pattern);
  return agg;
}
var formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
};
var exactPatterns = new Map([
  [base64Charset, base64],
  [base64urlCharset, base64url]
]);
var exactPattern = (p) => exactPatterns.get(p) ?? p;
var stringProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  json.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minLength = minimum;
  if (typeof maximum === "number")
    json.maxLength = maximum;
  if (format) {
    json.format = formatMap[format] ?? format;
    if (json.format === "")
      delete json.format;
    if (format === "time" || laxFormat) {
      delete json.format;
    }
  }
  if (contentEncoding)
    json.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const patternList = [...patterns].map(exactPattern);
    if (patternList.length === 1)
      json.pattern = patternList[0].source;
    else if (patternList.length > 1) {
      json.allOf = [
        ...patternList.map((regex) => ({
          ...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
var numberProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
  json.type = isInt ? "integer" : "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json.minimum = exclusiveMinimum;
      json.exclusiveMinimum = true;
    } else {
      json.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json.maximum = exclusiveMaximum;
      json.exclusiveMaximum = true;
    } else {
      json.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json.maximum = maximum;
  }
  if (multipleOf) {
    const divisors = new Set;
    for (const divisor of multipleOf) {
      if (Number.isFinite(divisor) && divisor !== 0)
        divisors.add(Math.abs(divisor));
      else
        handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
    }
    const [first, ...rest] = divisors;
    if (first !== undefined)
      json.multipleOf = first;
    if (rest.length)
      json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
  }
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
  json.type = "boolean";
};
var neverProcessor = (_schema, _ctx, json, _params) => {
  json.not = {};
};
var unknownProcessor = (_schema, _ctx, _json, _params) => {};
var enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.length === 0) {
    json.not = {};
    return;
  }
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
var literalProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  if (def.values.length === 0) {
    json.not = {};
    return;
  }
  const vals = [];
  for (const val of def.values) {
    if (val === undefined) {
      if (handleUnrepresentable(schema, ctx, json, params, "Literal `undefined` cannot be represented in JSON Schema"))
        return;
    } else if (typeof val === "bigint") {
      if (handleUnrepresentable(schema, ctx, json, params, "BigInt literals cannot be represented in JSON Schema"))
        return;
      vals.push(Number(val));
    } else {
      vals.push(val);
    }
  }
  if (vals.length === 0) {} else if (vals.length === 1) {
    const val = vals[0];
    json.type = val === null ? "null" : typeof val;
    if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") {
      json.enum = [val];
    } else {
      json.const = val;
    }
  } else {
    if (vals.every((v) => typeof v === "number"))
      json.type = "number";
    if (vals.every((v) => typeof v === "string"))
      json.type = "string";
    if (vals.every((v) => typeof v === "boolean"))
      json.type = "boolean";
    if (vals.every((v) => v === null))
      json.type = "null";
    json.enum = vals;
  }
};
var customProcessor = (schema, ctx, json, params) => {
  handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
var transformProcessor = (schema, ctx, json, params) => {
  handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
var arrayProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = processSchema(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
function inputOptin(schema) {
  const def = schema._zod.def;
  if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) {
    return inputOptin(def.out);
  }
  if (def.type === "catch") {
    return inputOptin(def.innerType);
  }
  return schema._zod.optin;
}
var objectProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const shape = def.shape;
  const symbolKeys = Object.getOwnPropertySymbols(shape);
  if (symbolKeys.length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) {
    return;
  }
  json.type = "object";
  json.properties = {};
  for (const key in shape) {
    assignProp(json.properties, key, processSchema(shape[key], ctx, {
      ...params,
      path: [...params.path, "properties", key]
    }));
  }
  const requiredKeys = [];
  for (const key of Object.keys(shape)) {
    const field = def.shape[key];
    if (ctx.io === "input" ? inputOptin(field) === undefined : field._zod.optout === undefined) {
      requiredKeys.push(key);
    }
  }
  if (requiredKeys.length > 0) {
    json.required = requiredKeys;
  }
  if (def.catchall?._zod.def.type === "never") {
    json.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx.io === "output")
      json.additionalProperties = false;
  } else if (def.catchall) {
    json.additionalProperties = processSchema(def.catchall, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
var unionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => processSchema(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
var intersectionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const a = processSchema(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = processSchema(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => ("allOf" in val) && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
  ctx.intersections.push(allOf);
};
function stringifyKeyNames(bySchema, json, visited) {
  if (json.$ref) {
    if (visited.has(json))
      return json;
    visited.add(json);
    const def = bySchema.get(json)?.def;
    if (!def)
      return json;
    const inlined = stringifyKeyNames(bySchema, def, visited);
    return inlined === def ? json : inlined;
  }
  for (const keyword of ["anyOf", "oneOf"]) {
    const branches = json[keyword];
    if (!Array.isArray(branches))
      continue;
    const mapped = branches.map((branch) => stringifyKeyNames(bySchema, branch, visited));
    if (mapped.some((branch, i) => branch !== branches[i]))
      json = { ...json, [keyword]: mapped };
  }
  const types = Array.isArray(json.type) ? json.type : [json.type];
  const numericType = !types.includes("string") && types.some((t) => t === "number" || t === "integer");
  const values = json.enum ?? (json.const !== undefined ? [json.const] : undefined);
  if (!numericType && !values?.some((v) => typeof v === "number"))
    return json;
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, format, id, ...rest } = json;
  if (rest.enum)
    rest.enum = rest.enum.map((v) => typeof v === "number" ? String(v) : v);
  else if (typeof rest.const === "number")
    rest.const = String(rest.const);
  if (!numericType)
    return rest;
  rest.type = "string";
  if (!values)
    rest.pattern = (types.includes("number") ? number : integer).source;
  return rest;
}
var pendingRecords = new WeakMap;
function rewriteKeyNames(ctx) {
  const bySchema = new Map;
  for (const entry of ctx.seen.values()) {
    if (entry.def && !bySchema.has(entry.schema))
      bySchema.set(entry.schema, entry);
  }
  const rewrites = new Map;
  for (const record of pendingRecords.get(ctx) ?? []) {
    const seen = ctx.seen.get(record);
    const names = (seen?.def ?? seen?.schema)?.propertyNames;
    if (!names || names === true || rewrites.has(names))
      continue;
    const rewritten = stringifyKeyNames(bySchema, names, new Set);
    if (rewritten !== names)
      rewrites.set(names, rewritten);
  }
  if (!rewrites.size)
    return;
  for (const entry of ctx.seen.values()) {
    for (const carrier of [entry.schema, entry.def]) {
      const rewritten = carrier && rewrites.get(carrier.propertyNames);
      if (rewritten)
        carrier.propertyNames = rewritten;
    }
  }
}
var recordProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  const keyType = def.keyType;
  const patterns = aggregateChecks(keyType).patterns;
  if (def.mode === "loose" && patterns && patterns.size > 0) {
    const valueSchema = processSchema(def.valueType, ctx, {
      ...params,
      path: [...params.path, "patternProperties", "*"]
    });
    json.patternProperties = {};
    for (const pattern of patterns) {
      assignProp(json.patternProperties, exactPattern(pattern).source, valueSchema);
    }
  } else {
    if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
      json.propertyNames = processSchema(def.keyType, ctx, {
        ...params,
        path: [...params.path, "propertyNames"]
      });
      let pending = pendingRecords.get(ctx);
      if (!pending) {
        pending = [];
        pendingRecords.set(ctx, pending);
        ctx.deferred.push(() => rewriteKeyNames(ctx));
      }
      pending.push(schema);
    }
    json.additionalProperties = processSchema(def.valueType, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
  const keyValues = keyType._zod.values;
  const omittableOnInput = ctx.io === "input" && inputOptin(def.valueType) !== undefined;
  if (keyValues && !def.partial && !omittableOnInput) {
    const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
    if (validKeyValues.length > 0) {
      json.required = validKeyValues.map(String);
    }
  }
};
var nullableProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const inner = processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
  let unrepresentable = false;
  const serialized = JSON.stringify(value, (_, val) => {
    if (typeof val !== "bigint")
      return val;
    unrepresentable = true;
    return null;
  });
  if (!unrepresentable)
    return JSON.parse(serialized);
  handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
  return UNREPRESENTABLE_DEFAULT;
}
var defaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
  if (value !== UNREPRESENTABLE_DEFAULT)
    json.default = value;
};
var prefaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io !== "input")
    return;
  const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
  if (value !== UNREPRESENTABLE_DEFAULT)
    json._prefault = value;
};
var catchProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(undefined);
  } catch {
    handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
    return;
  }
  json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  processSchema(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
// node_modules/zod/v4/classic/errors.js
var _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
  Object.defineProperty(proto, key, {
    configurable: true,
    enumerable: false,
    get() {
      const value = make(this);
      Object.defineProperty(this, key, { value, configurable: true, writable: true });
      return value;
    },
    set(value) {
      Object.defineProperty(this, key, { value, configurable: true, writable: true });
    }
  });
}
var initializer2 = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  const proto = Object.getPrototypeOf(inst);
  if (_installedErrorProtos.has(proto))
    return;
  _installedErrorProtos.add(proto);
  _lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
  _lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
  _lazyMethod(proto, "addIssue", (self) => (issue) => {
    self.issues.push(issue);
    self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
  });
  _lazyMethod(proto, "addIssues", (self) => (issues) => {
    self.issues.push(...issues);
    self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
  });
  Object.defineProperty(proto, "isEmpty", {
    configurable: true,
    enumerable: false,
    get() {
      return this.issues.length === 0;
    }
  });
};
var ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer2, undefined, {
  Parent: Error
});

// node_modules/zod/v4/classic/parse.js
var parse2 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);

// node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
  if (!globalConfig.localeError)
    config(en_default());
}
function _ensureDefaultMemoizer() {
  if (!globalConfig.memoizer)
    config({ memoizer: memoizer() });
}
var ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  _ensureDefaultLocale();
  $ZodType.init(inst, def);
  inst.def = def;
  inst.type = def.type;
  return inst;
}, {
  check(...chks) {
    const def = this.def;
    return this.clone(mergeDefs(def, {
      checks: [
        ...def.checks ?? [],
        ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
      ]
    }), { parent: true });
  },
  with(...chks) {
    return this.check(...chks);
  },
  clone(def, params) {
    return clone(this, def, params);
  },
  brand() {
    return this;
  },
  register(reg, meta) {
    reg.add(this, meta);
    return this;
  },
  refine(check, params) {
    return this.check(refine(check, params));
  },
  superRefine(refinement, params) {
    return this.check(superRefine(refinement, params));
  },
  overwrite(fn) {
    return this.check(_overwrite(fn));
  },
  optional() {
    return optional(this);
  },
  exactOptional() {
    return exactOptional(this);
  },
  nullable() {
    return nullable(this);
  },
  nullish() {
    return optional(nullable(this));
  },
  nonoptional(params) {
    return nonoptional(this, params);
  },
  array() {
    return array(this);
  },
  or(arg) {
    return union([this, arg]);
  },
  and(arg) {
    return intersection(this, arg);
  },
  transform(tx) {
    return pipe(this, transform(tx));
  },
  default(d) {
    return _default(this, d);
  },
  prefault(d) {
    return prefault(this, d);
  },
  catch(params) {
    return _catch(this, params);
  },
  pipe(target) {
    return pipe(this, target);
  },
  readonly() {
    return readonly(this);
  },
  describe(description) {
    const cl = this.clone();
    globalRegistry.add(cl, { description });
    return cl;
  },
  meta(...args) {
    if (args.length === 0)
      return globalRegistry.get(this);
    const cl = this.clone();
    globalRegistry.add(cl, args[0]);
    return cl;
  },
  isOptional() {
    return this.safeParse(undefined).success;
  },
  isNullable() {
    return this.safeParse(null).success;
  },
  apply(fn, ...args) {
    return args.length === 0 ? fn(this) : fn(this, ...args);
  },
  get "~standard"() {
    return hide(this, "~standard", {
      ...standardProps(this),
      jsonSchema: {
        input: createStandardJSONSchemaMethod(this, "input"),
        output: createStandardJSONSchemaMethod(this, "output")
      }
    });
  },
  set "~standard"(value) {
    own(this, "~standard", value);
  },
  parse: function _parse(data, params) {
    return parse2(this, data, params, { callee: _parse });
  },
  parseAsync: async function _parseAsync(data, params) {
    return await parseAsync(this, data, params, { callee: _parseAsync });
  },
  safeParse(data, params) {
    return safeParse(this, data, params);
  },
  async safeParseAsync(data, params) {
    return safeParseAsync(this, data, params);
  },
  get spa() {
    return this?.safeParseAsync;
  },
  set spa(value) {
    own(this, "spa", value);
  },
  validate(data, params) {
    return validate(this, data, params);
  },
  validateAsync(data, params) {
    return validateAsync(this, data, params);
  },
  encode: function _encode(data, params) {
    return encode(this, data, params, { callee: _encode });
  },
  decode: function _decode(data, params) {
    return decode(this, data, params, { callee: _decode });
  },
  encodeAsync: async function _encodeAsync(data, params) {
    return await encodeAsync(this, data, params, { callee: _encodeAsync });
  },
  decodeAsync: async function _decodeAsync(data, params) {
    return await decodeAsync(this, data, params, { callee: _decodeAsync });
  },
  safeEncode(data, params) {
    return safeEncode(this, data, params);
  },
  safeDecode(data, params) {
    return safeDecode(this, data, params);
  },
  async safeEncodeAsync(data, params) {
    return safeEncodeAsync(this, data, params);
  },
  async safeDecodeAsync(data, params) {
    return safeDecodeAsync(this, data, params);
  },
  toJSONSchema(params) {
    return createToJSONSchemaMethod(this, {})(params);
  },
  get description() {
    return globalRegistry.get(this)?.description;
  },
  get _def() {
    return this._zod.def;
  }
});
var _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /* @__PURE__ */ derived({
  format: (inst) => aggregateChecks(inst).format ?? null,
  minLength: (inst) => aggregateChecks(inst).minimum ?? null,
  maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
  regex(...args) {
    return this.check(_regex(...args));
  },
  includes(...args) {
    return this.check(_includes(...args));
  },
  startsWith(...args) {
    return this.check(_startsWith(...args));
  },
  endsWith(...args) {
    return this.check(_endsWith(...args));
  },
  min(...args) {
    return this.check(_minLength(...args));
  },
  max(...args) {
    return this.check(_maxLength(...args));
  },
  length(...args) {
    return this.check(_length(...args));
  },
  nonempty(...args) {
    return this.check(_minLength(1, ...args));
  },
  lowercase(params) {
    return this.check(_lowercase(params));
  },
  uppercase(params) {
    return this.check(_uppercase(params));
  },
  trim() {
    return this.check(_trim());
  },
  normalize(...args) {
    return this.check(_normalize(...args));
  },
  toLowerCase() {
    return this.check(_toLowerCase());
  },
  toUpperCase() {
    return this.check(_toUpperCase());
  },
  slugify() {
    return this.check(_slugify());
  }
}));
var ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
}, {
  email(params) {
    return this.check(_email(ZodEmail, params));
  },
  url(params) {
    return this.check(_url(ZodURL, params));
  },
  jwt(params) {
    return this.check(_jwt(ZodJWT, params));
  },
  emoji(params) {
    return this.check(_emoji2(ZodEmoji, params));
  },
  guid(params) {
    return this.check(_guid(ZodGUID, params));
  },
  uuid(params) {
    return this.check(_uuid(ZodUUID, params));
  },
  uuidv4(params) {
    return this.check(_uuidv4(ZodUUID, params));
  },
  uuidv6(params) {
    return this.check(_uuidv6(ZodUUID, params));
  },
  uuidv7(params) {
    return this.check(_uuidv7(ZodUUID, params));
  },
  nanoid(params) {
    return this.check(_nanoid(ZodNanoID, params));
  },
  cuid(params) {
    return this.check(_cuid(ZodCUID, params));
  },
  cuid2(params) {
    return this.check(_cuid2(ZodCUID2, params));
  },
  ulid(params) {
    return this.check(_ulid(ZodULID, params));
  },
  base64(params) {
    return this.check(_base64(ZodBase64, params));
  },
  base64url(params) {
    return this.check(_base64url(ZodBase64URL, params));
  },
  xid(params) {
    return this.check(_xid(ZodXID, params));
  },
  ksuid(params) {
    return this.check(_ksuid(ZodKSUID, params));
  },
  ipv4(params) {
    return this.check(_ipv4(ZodIPv4, params));
  },
  ipv6(params) {
    return this.check(_ipv6(ZodIPv6, params));
  },
  cidrv4(params) {
    return this.check(_cidrv4(ZodCIDRv4, params));
  },
  cidrv6(params) {
    return this.check(_cidrv6(ZodCIDRv6, params));
  },
  e164(params) {
    return this.check(_e164(ZodE164, params));
  },
  datetime(params) {
    return this.check(_isoDateTime(ZodISODateTime, params));
  },
  date(params) {
    return this.check(_isoDate(ZodISODate, params));
  },
  time(params) {
    return this.check(_isoTime(ZodISOTime, params));
  },
  duration(params) {
    return this.check(_isoDuration(ZodISODuration, params));
  }
});
function string2(params) {
  return _string(ZodString, params);
}
var ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
var ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function url(params) {
  return _url(ZodURL, params);
}
var ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
  inst.isFinite = true;
}, /* @__PURE__ */ derived({
  minValue: (inst) => {
    const { minimum, exclusiveMinimum } = aggregateChecks(inst);
    return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
  },
  maxValue: (inst) => {
    const { maximum, exclusiveMaximum } = aggregateChecks(inst);
    return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
  },
  isInt: (inst) => {
    const { isInt, multipleOf } = aggregateChecks(inst);
    return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
  },
  format: (inst) => aggregateChecks(inst).format ?? null
}, {
  gt(value, params) {
    return this.check(_gt(value, params));
  },
  gte(value, params) {
    return this.check(_gte(value, params));
  },
  min(value, params) {
    return this.check(_gte(value, params));
  },
  lt(value, params) {
    return this.check(_lt(value, params));
  },
  lte(value, params) {
    return this.check(_lte(value, params));
  },
  max(value, params) {
    return this.check(_lte(value, params));
  },
  int(params) {
    return this.check(int(params));
  },
  safe(params) {
    return this.check(int(params));
  },
  positive(params) {
    return this.check(_gt(0, params));
  },
  nonnegative(params) {
    return this.check(_gte(0, params));
  },
  negative(params) {
    return this.check(_lt(0, params));
  },
  nonpositive(params) {
    return this.check(_lte(0, params));
  },
  multipleOf(value, params) {
    return this.check(_multipleOf(value, params));
  },
  step(value, params) {
    return this.check(_multipleOf(value, params));
  },
  finite() {
    return this;
  }
}));
function number2(params) {
  return _number(ZodNumber, params);
}
var ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return _int(ZodNumberFormat, params);
}
var ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean2(params) {
  return _boolean(ZodBoolean, params);
}
var ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unknownProcessor(inst, ctx, json, params);
});
function unknown() {
  return _unknown(ZodUnknown);
}
var ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
  return _never(ZodNever, params);
}
var ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
  inst.element = def.element;
}, {
  min(n, params) {
    return this.check(_minLength(n, params));
  },
  nonempty(params) {
    return this.check(_minLength(1, params));
  },
  max(n, params) {
    return this.check(_maxLength(n, params));
  },
  length(n, params) {
    return this.check(_length(n, params));
  },
  unwrap() {
    return this.element;
  }
});
function array(element, params) {
  return _array(ZodArray, element, params);
}
var ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
  installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
  keyof() {
    return _enum(Object.keys(this._zod.def.shape));
  },
  catchall(catchall) {
    return this.clone(mergeDefs(this._zod.def, { catchall }));
  },
  passthrough() {
    return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
  },
  loose() {
    return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
  },
  strict() {
    return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
  },
  strip() {
    return this.clone(mergeDefs(this._zod.def, { catchall: undefined }));
  },
  extend(incoming) {
    return extend(this, incoming);
  },
  safeExtend(incoming) {
    return safeExtend(this, incoming);
  },
  merge(other) {
    return merge(this, other);
  },
  pick(mask) {
    return pick(this, mask);
  },
  omit(mask) {
    return omit(this, mask);
  },
  partial(...args) {
    return partial(ZodOptional, this, args[0]);
  },
  exactPartial(...args) {
    return partial(ZodExactOptional, this, args[0], "exactPartial");
  },
  required(...args) {
    return required(ZodNonOptional, this, args[0]);
  }
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...normalizeParams(params)
  };
  return new ZodObject(def);
}
function looseObject(shape, params) {
  return new ZodObject({
    type: "object",
    shape,
    catchall: unknown(),
    ...normalizeParams(params)
  });
}
var ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
var ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
var ZodRecord = /* @__PURE__ */ $constructor("ZodRecord", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodRecord.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
  if (!valueType || !valueType._zod) {
    return new ZodRecord({
      type: "record",
      keyType: string2(),
      valueType: keyType,
      ...normalizeParams(valueType)
    });
  }
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
var ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
  inst.enum = def.entries;
  inst.options = [...inst._zod.values];
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
var ZodLiteral = /* @__PURE__ */ $constructor("ZodLiteral", (inst, def) => {
  $ZodLiteral.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
  inst.values = new Set(def.values);
  Object.defineProperty(inst, "value", {
    get() {
      if (def.values.length > 1) {
        throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
      }
      return def.values[0];
    }
  });
});
function literal(value, params) {
  return new ZodLiteral({
    type: "literal",
    values: Array.isArray(value) ? value : [value],
    ...normalizeParams(params)
  });
}
var ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        if (!("input" in _issue))
          _issue.input = payload.value;
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output) => {
        payload.value = output;
        return payload;
      });
    }
    payload.value = output;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
var ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
var ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
var ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
var ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
var ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
  });
}
var ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
  });
}
var ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
var ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
}
// src/error-message.ts
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/setup/user-json.ts
import { readFileSync as readFileSync2 } from "fs";
var BOM = "\uFEFF";
function withoutBom(text) {
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}
function parseUserJson(text) {
  return JSON.parse(withoutBom(text));
}
function readUserJson(file) {
  return parseUserJson(readFileSync2(file, "utf8"));
}

// src/gateway/history.ts
import { Database } from "bun:sqlite";
import { mkdirSync as mkdirSync2, statSync as statSync2 } from "fs";
import { dirname as dirname2 } from "path";
var HISTORY_RETENTION_DAYS = 90;
var HISTORY_MAX_RETENTION_DAYS = 3650;
var HISTORY_FLUSH_MS = 250;
var HISTORY_BATCH_MAX = 200;
var HISTORY_PURGE_EVERY_MS = 24 * 60 * 60 * 1000;
var HISTORY_RETRY_MS = 60 * 1000;
var HISTORY_SCHEMA_VERSION = 2;
var CREATE_REQUESTS = `
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    session TEXT,
    agent TEXT,
    outcome TEXT,
    model TEXT NOT NULL,
    slot TEXT,
    profile TEXT,
    target TEXT NOT NULL,
    status INTEGER NOT NULL,
    ms INTEGER NOT NULL,
    next_target TEXT,
    breaker TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cache_read_tokens INTEGER,
    cache_write_tokens INTEGER,
    cost_usd REAL,
    cost_estimated INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS requests_at ON requests(at);
  CREATE INDEX IF NOT EXISTS requests_session_at ON requests(session, at);
`;
function openDatabase(file) {
  mkdirSync2(dirname2(file), { mode: 448, recursive: true });
  const db = new Database(file, { create: true });
  db.run("PRAGMA auto_vacuum = INCREMENTAL");
  const auto = db.query("PRAGMA auto_vacuum").get();
  if (auto?.auto_vacuum !== 2)
    db.run("VACUUM");
  const mode = db.query("PRAGMA journal_mode = WAL").get();
  if (mode?.journal_mode.toLowerCase() !== "wal") {
    db.run("PRAGMA busy_timeout = 5000");
  } else {
    db.run("PRAGMA synchronous = NORMAL");
    db.run("PRAGMA busy_timeout = 5000");
  }
  const version = db.query("PRAGMA user_version").get();
  if ((version?.user_version ?? 0) > HISTORY_SCHEMA_VERSION) {
    db.close();
    throw new Error(`${file} was written by a newer cc-smart-dev-kit (schema ${String(version?.user_version)}, this one reads ${String(HISTORY_SCHEMA_VERSION)})`);
  }
  db.run(CREATE_REQUESTS);
  const columns = db.query("PRAGMA table_info(requests)").all();
  if (!columns.some((column) => column.name === "profile")) {
    db.run("ALTER TABLE requests ADD COLUMN profile TEXT");
  }
  for (const name of ["agent", "outcome"]) {
    if (!columns.some((column) => column.name === name)) {
      db.run(`ALTER TABLE requests ADD COLUMN ${name} TEXT`);
    }
  }
  if ((version?.user_version ?? 0) < HISTORY_SCHEMA_VERSION) {
    db.run(`PRAGMA user_version = ${String(HISTORY_SCHEMA_VERSION)}`);
  }
  setFileMode(file, 384);
  return db;
}
var INSERT_ROW = `INSERT INTO requests
  (at, session, model, slot, profile, target, status, ms, next_target, breaker,
   input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, cost_estimated, agent, outcome)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
function insertValues(row) {
  return [
    row.at,
    row.session,
    row.model,
    row.slot,
    row.profile,
    row.target,
    row.status,
    row.ms,
    row.nextTarget,
    row.breaker,
    row.tokens?.input ?? null,
    row.tokens?.output ?? null,
    row.tokens?.cacheRead ?? null,
    row.tokens?.cacheWrite ?? null,
    row.cost?.usd ?? null,
    row.cost?.estimated === true ? 1 : 0,
    row.agent ?? null,
    row.outcome ?? null
  ];
}
function createHistoryWriter(options) {
  const flushAfterMs = options.flushAfterMs ?? HISTORY_FLUSH_MS;
  const now = options.now ?? (() => Date.now());
  let buffer = [];
  let db = null;
  let timer = null;
  let closed = false;
  let lastError = "";
  let retryAt = 0;
  let lastPurgeAt = 0;
  const fail = (error) => {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== lastError)
      options.log(`ERROR cannot write the request history: ${message}`);
    lastError = message;
    retryAt = now() + HISTORY_RETRY_MS;
    buffer = buffer.slice(-HISTORY_BATCH_MAX);
  };
  const purge = (database, retentionDays) => {
    const at = now();
    if (at - lastPurgeAt < HISTORY_PURGE_EVERY_MS)
      return;
    lastPurgeAt = at;
    if (retentionDays <= 0)
      return;
    const cutoff = at - retentionDays * 24 * 60 * 60 * 1000;
    database.run("DELETE FROM requests WHERE at < ?", [cutoff]);
    database.run("PRAGMA incremental_vacuum");
  };
  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (closed || buffer.length === 0)
      return;
    const rows = buffer;
    buffer = [];
    if (now() < retryAt) {
      buffer = rows.slice(-HISTORY_BATCH_MAX);
      return;
    }
    try {
      if (db === null)
        db = openDatabase(options.file);
      const insert = db.query(INSERT_ROW);
      const write = db.transaction((batch) => {
        for (const row of batch)
          insert.run(...insertValues(row));
      });
      write(rows);
      lastError = "";
      purge(db, options.retentionDays());
    } catch (error) {
      fail(error);
    }
  };
  const schedule = () => {
    if (timer !== null || closed)
      return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, flushAfterMs);
    timer.unref?.();
  };
  return {
    close() {
      flush();
      if (db !== null) {
        db.close();
        db = null;
      }
      closed = true;
    },
    enabled: () => !closed && options.retentionDays() > 0,
    flush,
    pending: () => buffer.length,
    record(row) {
      if (closed)
        return;
      const days = options.retentionDays();
      if (days <= 0)
        return;
      buffer.push(row);
      if (buffer.length >= HISTORY_BATCH_MAX)
        flush();
      else
        schedule();
    },
    retentionDays: () => options.retentionDays()
  };
}

// src/gateway/targets.ts
var BACKEND_EFFORT_LEVELS = ["none", "low", "medium", "high", "xhigh", "max"];
var BACKEND_NAME = /^[a-z0-9][a-z0-9_-]*$/;
var SLOT_PREFIX = "cc-smart-dev-kit-";
var SLOT_KEY = /^cc-smart-dev-kit-[a-z0-9][a-z0-9-]*$/;
var CONTEXT_SUFFIX = /\[1m\]$/i;
function isBackendName(name) {
  return BACKEND_NAME.test(name);
}
function isSlotKey(name) {
  return SLOT_KEY.test(name);
}
var CLAUDE_MODEL_ID = /^claude-[A-Za-z0-9][A-Za-z0-9._@-]{0,79}$/;
function isClaudeModelId(name) {
  return CLAUDE_MODEL_ID.test(name);
}
function withoutContextSuffix(name) {
  return name.replace(CONTEXT_SUFFIX, "");
}
var PROFILE_PATH_PREFIX = "/p/";
var PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
function isProfileName(name) {
  return PROFILE_NAME.test(name);
}
function profileFromPath(pathname) {
  if (!pathname.startsWith(PROFILE_PATH_PREFIX))
    return { name: null, path: pathname };
  const rest = pathname.slice(PROFILE_PATH_PREFIX.length);
  const slash = rest.indexOf("/");
  const name = slash === -1 ? rest : rest.slice(0, slash);
  if (name === "")
    return { name: null, path: pathname };
  return { name, path: slash === -1 ? "/" : rest.slice(slash) };
}
function formatTarget(target) {
  return target.kind === "anthropic" ? target.model : `${target.backend}:${target.model}`;
}
function parseTarget(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("claude-")) {
    if (trimmed.length === "claude-".length || /\s/.test(trimmed)) {
      return { error: `"${text}" is not a Claude model id` };
    }
    return { target: { kind: "anthropic", model: trimmed } };
  }
  const colon = trimmed.indexOf(":");
  if (colon === -1) {
    return { error: `"${text}" is neither claude-<id> nor <backend>:<model>` };
  }
  const backend = trimmed.slice(0, colon);
  const model = trimmed.slice(colon + 1);
  if (!isBackendName(backend)) {
    return { error: `"${backend}" is not a backend name (a-z, 0-9, - and _)` };
  }
  if (model === "" || /\s/.test(model)) {
    return { error: `"${text}" names no model after "${backend}:"` };
  }
  return { target: { backend, kind: "backend", model } };
}
function resolveAlias(model, aliases) {
  if (typeof model !== "string" || model === "")
    return null;
  const name = withoutContextSuffix(model);
  if (!Object.hasOwn(aliases, name))
    return null;
  const to = aliases[name];
  return to === undefined ? null : { from: name, to };
}
function resolveRoute(model, config) {
  if (typeof model !== "string" || model === "" || model.startsWith("claude-")) {
    return { kind: "anthropic" };
  }
  const name = withoutContextSuffix(model);
  if (isSlotKey(name)) {
    const texts = Object.hasOwn(config.slots, name) ? config.slots[name] : undefined;
    if (texts === undefined)
      return { kind: "unknown-slot", slot: name };
    const targets = [];
    for (const text of texts) {
      const parsed = parseTarget(text);
      if ("target" in parsed)
        targets.push(parsed.target);
    }
    return { kind: "slot", slot: name, targets };
  }
  const parsed = parseTarget(name);
  if ("target" in parsed && parsed.target.kind === "backend" && Object.hasOwn(config.backends, parsed.target.backend)) {
    return { kind: "explicit", target: parsed.target };
  }
  return { kind: "anthropic" };
}
var GUARD_PROMPT = "You are a security monitor for autonomous AI coding agents";
function isAutoModeGuard(body, aliases = {}) {
  const model = body.model;
  if (typeof model !== "string")
    return false;
  const tools = body.tools;
  if (Array.isArray(tools) && tools.length > 0)
    return false;
  const name = withoutContextSuffix(model);
  if (!model.startsWith("claude-") && !isSlotKey(name) && !Object.hasOwn(aliases, name)) {
    return false;
  }
  const system = body.system;
  if (typeof system === "string")
    return system.includes(GUARD_PROMPT);
  if (!Array.isArray(system))
    return false;
  return system.some((block) => {
    if (typeof block !== "object" || block === null || !("text" in block))
      return false;
    return typeof block.text === "string" && block.text.includes(GUARD_PROMPT);
  });
}
function resolveRequestRoute(body, config, guard) {
  const route = resolveRoute(body.model, config);
  if (!guard)
    return route;
  if (route.kind === "explicit")
    return { kind: "anthropic-as-sent" };
  if (route.kind !== "slot")
    return route;
  const claude = route.targets.filter((target) => target.kind === "anthropic");
  return claude.length > 0 ? { ...route, targets: claude } : { kind: "anthropic-as-sent" };
}
var JUDGE_SLOT = "cc-smart-dev-kit-judge";
var MODEL_SLOTS = {
  "cc-smart-dev-kit-fable": "fable",
  "cc-smart-dev-kit-opus": "opus"
};
var CLAUDE_FAMILIES = ["opus", "sonnet", "haiku", "fable"];
var WORKER_SLOT = "cc-smart-dev-kit-worker";
var FAMILY_SLOTS = {
  "cc-smart-dev-kit-scout": "haiku",
  [WORKER_SLOT]: "sonnet",
  ...MODEL_SLOTS
};
var PROVIDER_PREFIX = /^(?:[a-z0-9-]+\.)*claude-/;
function claudeFamily(model) {
  const name = `${withoutContextSuffix(model).toLowerCase()}-`;
  const prefix = PROVIDER_PREFIX.exec(name);
  if (prefix === null)
    return null;
  const id = name.slice(prefix[0].length - "claude-".length);
  return CLAUDE_FAMILIES.find((family) => id.includes(`-${family}-`)) ?? null;
}
var VERSION_AT_START = /^(\d{1,3})(?:-(\d{1,2})(?!\d))?(?!\d)/;
function claudeVersion(model) {
  const family = claudeFamily(model);
  if (family === null)
    return null;
  const name = `${withoutContextSuffix(model).toLowerCase()}-`;
  const id = name.slice((PROVIDER_PREFIX.exec(name)?.[0].length ?? 0) - "claude-".length);
  const at = id.indexOf(`-${family}-`);
  const before = id.slice("claude-".length, at);
  const after = id.slice(at + family.length + 2);
  const match = VERSION_AT_START.exec(before === "" ? after : before);
  if (match === null)
    return null;
  return { major: Number(match[1]), minor: match[2] === undefined ? 0 : Number(match[2]) };
}
function versionAtLeast(version, since) {
  return version.major !== since.major ? version.major > since.major : version.minor >= since.minor;
}
function familySlotKey(family) {
  return Object.keys(FAMILY_SLOTS).find((key) => FAMILY_SLOTS[key] === family) ?? null;
}
function familySlotFor(model) {
  if (typeof model !== "string")
    return null;
  const family = claudeFamily(model);
  if (family === null)
    return null;
  const slot = familySlotKey(family);
  return slot === null ? null : { model: withoutContextSuffix(model), slot };
}
function targetsInUse(targets, fallback) {
  return fallback ? [...targets] : targets.slice(0, 1);
}
function dateHeldReset(resetsAt) {
  if (resetsAt === null)
    return null;
  return Number.isNaN(new Date(resetsAt * 1000).getTime()) ? null : resetsAt;
}
function planUsageLimit(status, header) {
  if (status !== 429)
    return null;
  const state = header("anthropic-ratelimit-unified-status")?.trim().toLowerCase();
  if (state !== "rejected")
    return null;
  const overage = header("anthropic-ratelimit-unified-overage-status")?.trim().toLowerCase();
  if (overage !== undefined && overage !== "" && overage !== "rejected")
    return null;
  const claim = header("anthropic-ratelimit-unified-representative-claim")?.trim() ?? "";
  const reset = Number(header("anthropic-ratelimit-unified-reset")?.trim() ?? "");
  return {
    claim: /^[a-z0-9_]{1,40}$/.test(claim) ? claim : null,
    resetsAt: Number.isInteger(reset) && reset > 0 ? dateHeldReset(reset) : null
  };
}
var CAPACITY_STATUSES = new Set([408, 429, 500, 502, 503, 504, 529]);
function capacityFailureStatus(status) {
  return CAPACITY_STATUSES.has(status) || status >= 500 && status <= 599;
}
function fallbackKind(status, target) {
  if (CAPACITY_STATUSES.has(status))
    return "next";
  if (target.kind === "backend" && (status < 200 || status > 299))
    return "next-warn";
  return "stay";
}
var COOLDOWN_DEFAULT_SEC = { busy: 60, down: 30 };
var COOLDOWN_MAX_SEC = 600;
function cooldownSeconds(status, retryAfter) {
  let fallback = null;
  if (status === null || status === 408 || status >= 500)
    fallback = COOLDOWN_DEFAULT_SEC.down;
  if (status === 429)
    fallback = COOLDOWN_DEFAULT_SEC.busy;
  if (fallback === null)
    return null;
  const seconds = status !== null && retryAfter !== null ? retryAfter : fallback;
  return Math.min(Math.max(seconds, 0), COOLDOWN_MAX_SEC);
}

// src/gateway/config.ts
var DEFAULT_PORT = 20100;
var DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
var DEFAULT_FIRST_BYTE_MS = 60000;
var DEFAULT_STREAM_IDLE_MS = 120000;
var MAX_TIMER_MS = 2147483647;
function timerTooLong(consequence) {
  return `too long: at most ${MAX_TIMER_MS} ms, the longest a timer can wait (above it the wait is 1 ms and ${consequence})`;
}
var BREAKER_HOLD_CEILING_MS = 240000;
var BREAKER_HOLD_NON_STREAMING_MS = 60000;
var JUDGE_NEVER_HOLDS = "the judge never holds a request (a held safety check would freeze every action in auto mode), so it has no breaker switch";
var NO_CONFIG_MEANS = "every slot is off: each Claude model goes to Anthropic as Claude Code sent it (your own Claude login) until it is fixed";
var baseUrl = url({ protocol: /^https?$/ }).transform((url2) => url2.replace(/\/+$/, ""));
var backendSchema = looseObject({
  apiKey: string2().min(1),
  baseUrl
});
var keptChainSchema = looseObject({
  effort: record(string2(), _enum(BACKEND_EFFORT_LEVELS)).optional(),
  fallback: boolean2().optional(),
  targets: array(string2().min(1)).min(1)
});
var PROFILE_NAME_RULE = "a profile name is lower-case letters, digits and - (the /p/<name> of a project's URL), at most 64";
var SLOT_KEY_RULE = (slot) => `"${slot}" is not a slot key (cc-smart-dev-kit-<name>)`;
var profileSlotSchema = union([literal("claude"), array(string2().min(1)).min(1)], {
  error: 'a profile slot is "claude" (plain Claude for that slot there) or a chain: a list of one or more targets'
});
var profileSchema = looseObject({
  breaker: record(string2(), boolean2()).optional(),
  fallback: record(string2(), boolean2()).optional(),
  kept: record(string2(), keptChainSchema).optional(),
  slots: record(string2(), profileSlotSchema).optional()
});
var gatewayConfigSchema = looseObject({
  aliases: record(string2(), string2()).default({}),
  effort: record(string2(), record(string2(), _enum(BACKEND_EFFORT_LEVELS))).optional(),
  anthropicBaseUrl: literal(DEFAULT_ANTHROPIC_BASE_URL).default(DEFAULT_ANTHROPIC_BASE_URL),
  backends: record(string2().refine(isBackendName, "not a backend name"), backendSchema),
  judgeTested: record(string2(), string2()).optional(),
  kept: record(string2().refine(isSlotKey, "a slot key is cc-smart-dev-kit-<name>"), keptChainSchema).optional(),
  fallback: record(string2(), boolean2()).optional(),
  breaker: record(string2(), boolean2()).optional(),
  history: looseObject({
    retentionDays: int().min(0, "0 turns the request history off, which is the smallest value").max(HISTORY_MAX_RETENTION_DAYS, `at most ${String(HISTORY_MAX_RETENTION_DAYS)} days (ten years), so a typo cannot fill the disk`).optional()
  }).optional(),
  modelSlots: record(string2(), string2()).optional(),
  port: int().min(1).max(65535).default(DEFAULT_PORT),
  profiles: record(string2(), profileSchema).optional(),
  slots: record(string2(), array(string2()).min(1)),
  timeouts: looseObject({
    breakerHoldMs: int().min(0).max(BREAKER_HOLD_CEILING_MS, `too long: at most ${BREAKER_HOLD_CEILING_MS} ms (${BREAKER_HOLD_CEILING_MS / 1000} s), because a longer hold risks Claude Code giving up on the request`).optional(),
    firstByteMs: int().positive().max(MAX_TIMER_MS, timerTooLong("every wait it bounds would end at once")).default(DEFAULT_FIRST_BYTE_MS),
    streamIdleMs: int().positive().max(MAX_TIMER_MS, timerTooLong("every stream would be cut")).optional()
  }).default({ firstByteMs: DEFAULT_FIRST_BYTE_MS }),
  version: literal(1)
}).superRefine((config, ctx) => {
  for (const [slot, pins] of Object.entries(config.effort ?? {})) {
    if (!isSlotKey(slot))
      ctx.addIssue({ code: "custom", message: SLOT_KEY_RULE(slot), path: ["effort", slot] });
    effortIssues(pins, ["effort", slot], ctx);
  }
  for (const [slot, saved] of Object.entries(config.kept ?? {})) {
    effortIssues(saved.effort ?? {}, ["kept", slot, "effort"], ctx);
  }
  for (const slot of Object.keys(config.slots)) {
    if (!isSlotKey(slot))
      ctx.addIssue({ code: "custom", message: SLOT_KEY_RULE(slot), path: ["slots", slot] });
  }
  for (const [slot, targets] of Object.entries(config.slots)) {
    chainIssues(config, targets, ["slots", slot], ctx);
  }
  for (const [name, profile] of Object.entries(config.profiles ?? {})) {
    if (!isProfileName(name)) {
      ctx.addIssue({ code: "custom", message: PROFILE_NAME_RULE, path: ["profiles", name] });
      continue;
    }
    for (const field of ["slots", "kept"]) {
      for (const slot of Object.keys(profile[field] ?? {})) {
        if (isSlotKey(slot))
          continue;
        ctx.addIssue({
          code: "custom",
          message: SLOT_KEY_RULE(slot),
          path: ["profiles", name, field, slot]
        });
      }
    }
    for (const [slot, chain] of Object.entries(profile.slots ?? {})) {
      if (chain === "claude")
        continue;
      chainIssues(config, chain, ["profiles", name, "slots", slot], ctx);
    }
    const chained = new Set([...Object.keys(config.slots), ...Object.keys(profile.slots ?? {})].filter((slot) => profileSlotChain(config, profile, slot) !== null));
    for (const slot of Object.keys(profile.fallback ?? {})) {
      if (slot !== JUDGE_SLOT && !chained.has(slot)) {
        ctx.addIssue({
          code: "custom",
          message: `fallback names slot "${slot}", which profile "${name}" has no chain for (a slot with no chain has nothing to fall back to)`,
          path: ["profiles", name, "fallback", slot]
        });
      }
    }
    for (const slot of Object.keys(profile.breaker ?? {})) {
      if (slot === JUDGE_SLOT) {
        ctx.addIssue({
          code: "custom",
          message: `breaker names ${slot}: ${JUDGE_NEVER_HOLDS}`,
          path: ["profiles", name, "breaker", slot]
        });
      } else if (!chained.has(slot)) {
        ctx.addIssue({
          code: "custom",
          message: `breaker names slot "${slot}", which profile "${name}" has no chain for (a slot with no chain has no request to hold)`,
          path: ["profiles", name, "breaker", slot]
        });
      }
    }
  }
  for (const [name, to] of Object.entries(config.aliases)) {
    const error = aliasError(name, to, config);
    if (error !== null)
      ctx.addIssue({ code: "custom", message: error, path: ["aliases", name] });
  }
  for (const [model, slot] of Object.entries(config.modelSlots ?? {})) {
    const error = modelSlotError(model, slot, config.slots);
    if (error !== null) {
      ctx.addIssue({ code: "custom", message: error, path: ["modelSlots", model] });
    }
  }
  for (const slot of Object.keys(config.fallback ?? {})) {
    if (slot !== JUDGE_SLOT && !Object.hasOwn(config.slots, slot)) {
      ctx.addIssue({
        code: "custom",
        message: `fallback names slot "${slot}", which is not in slots (a slot with no chain has nothing to fall back to)`,
        path: ["fallback", slot]
      });
    }
  }
  for (const slot of Object.keys(config.breaker ?? {})) {
    if (slot === JUDGE_SLOT) {
      ctx.addIssue({
        code: "custom",
        message: `breaker names ${slot}: ${JUDGE_NEVER_HOLDS}`,
        path: ["breaker", slot]
      });
    } else if (!Object.hasOwn(config.slots, slot)) {
      ctx.addIssue({
        code: "custom",
        message: `breaker names slot "${slot}", which is not in slots (a slot with no chain has no request to hold)`,
        path: ["breaker", slot]
      });
    }
  }
});
function chainIssues(config, targets, path, ctx) {
  targets.forEach((text, index) => {
    const parsed = parseTarget(text);
    if ("error" in parsed) {
      ctx.addIssue({ code: "custom", message: parsed.error, path: [...path, index] });
    } else if (parsed.target.kind === "backend" && !Object.hasOwn(config.backends, parsed.target.backend)) {
      ctx.addIssue({
        code: "custom",
        message: `"${text}" names backend "${parsed.target.backend}", which is not in backends`,
        path: [...path, index]
      });
    }
  });
}
function effortIssues(pins, path, ctx) {
  for (const target of Object.keys(pins)) {
    const parsed = parseTarget(target);
    const error = "error" in parsed ? parsed.error : parsed.target.kind === "anthropic" ? "a Claude target cannot pin effort: Anthropic gets only the fields its model refuses changed" : null;
    if (error !== null)
      ctx.addIssue({ code: "custom", message: error, path: [...path, target] });
  }
}
function effortPin(config, slot, target) {
  const parsed = parseTarget(target);
  if (!("target" in parsed) || parsed.target.kind !== "backend")
    return;
  if (!Object.hasOwn(config.slots, slot) || !config.slots[slot]?.includes(target))
    return;
  const pins = config.effort;
  if (pins === undefined || !Object.hasOwn(pins, slot))
    return;
  const own = pins[slot];
  return own !== undefined && Object.hasOwn(own, target) ? own[target] : undefined;
}
function profileNamesSlot(config, profile, slot) {
  const named = config.profiles !== undefined && Object.hasOwn(config.profiles, profile);
  const slots = named ? config.profiles?.[profile]?.slots : undefined;
  return slots !== undefined && Object.hasOwn(slots, slot);
}
function profileSlotChain(config, profile, slot) {
  const own = profile.slots !== undefined && Object.hasOwn(profile.slots, slot) ? profile.slots[slot] : undefined;
  if (own === "claude")
    return null;
  if (own !== undefined)
    return own;
  return Object.hasOwn(config.slots, slot) ? config.slots[slot] ?? null : null;
}
function modelSlotError(model, slot, slots) {
  if (!model.startsWith("claude-") || /\s/.test(model) || model === "claude-") {
    return `modelSlots key "${model}" is not a Claude model id`;
  }
  if (withoutContextSuffix(model) !== model) {
    return `modelSlots key "${model}": write it without [1m]; the router looks names up without it`;
  }
  const family = Object.hasOwn(MODEL_SLOTS, slot) ? MODEL_SLOTS[slot] : undefined;
  if (family === undefined) {
    return `modelSlots "${model}" points at "${slot}", which is not a model slot (${Object.keys(MODEL_SLOTS).sort().join(", ")})`;
  }
  if (claudeFamily(model) !== family) {
    return `modelSlots "${model}" points at ${slot}, which is for ${family} models`;
  }
  if (!Object.hasOwn(slots, slot)) {
    return `modelSlots "${model}" points at slot "${slot}", which is not in slots`;
  }
  return null;
}
function fallbackOn(config, slot) {
  const set = config.fallback;
  if (set !== undefined && Object.hasOwn(set, slot))
    return set[slot] === true;
  return slot === JUDGE_SLOT;
}
function breakerOn(config, slot) {
  if (slot === JUDGE_SLOT)
    return false;
  const set = config.breaker;
  if (set !== undefined && Object.hasOwn(set, slot))
    return set[slot] === true;
  return true;
}
function breakerHoldMs(config) {
  return config.timeouts.breakerHoldMs ?? BREAKER_HOLD_CEILING_MS;
}
function streamIdleMs(config) {
  return config.timeouts.streamIdleMs ?? DEFAULT_STREAM_IDLE_MS;
}
function historyRetentionDays(config) {
  return config.history?.retentionDays ?? HISTORY_RETENTION_DAYS;
}
function aliasError(name, to, config) {
  if (name.trim() === "" || /\s/.test(name))
    return `alias "${name}" is not a model name`;
  if (withoutContextSuffix(name) !== name) {
    return `alias "${name}": write it without [1m]; the router looks names up without it`;
  }
  if (name.startsWith("claude-"))
    return `alias "${name}": a claude-\u2026 name cannot be an alias`;
  if (Object.hasOwn(config.slots, name)) {
    return `alias "${name}" has the name of a slot; a slot cannot be an alias too`;
  }
  if (Object.hasOwn(config.aliases, to)) {
    return `alias "${name}" points at "${to}", which is an alias too; point it at a slot or a model`;
  }
  if (isSlotKey(to)) {
    return Object.hasOwn(config.slots, to) || Object.hasOwn(config.kept ?? {}, to) || Object.hasOwn(FAMILY_SLOTS, to) || to === JUDGE_SLOT ? null : `alias "${name}" points at slot "${to}", which is no slot: not in slots, not saved in kept, and none of the five`;
  }
  const parsed = parseTarget(to);
  if ("error" in parsed)
    return `alias "${name}": ${parsed.error}`;
  if (parsed.target.kind === "backend" && !Object.hasOwn(config.backends, parsed.target.backend)) {
    return `alias "${name}" names backend "${parsed.target.backend}", which is not in backends`;
  }
  return null;
}
function profileNames(config) {
  return Object.keys(config.profiles ?? {}).sort();
}
function profileView(config, name) {
  if (!isProfileName(name))
    return null;
  const profile = config.profiles !== undefined && Object.hasOwn(config.profiles, name) ? config.profiles[name] : undefined;
  if (profile === undefined)
    return null;
  const slots = { ...config.slots };
  for (const slot of Object.keys(profile.slots ?? {})) {
    const chain = profileSlotChain(config, profile, slot);
    if (chain === null)
      delete slots[slot];
    else
      slots[slot] = chain;
  }
  const view = { ...config, slots };
  const fallback = { ...config.fallback, ...profile.fallback };
  if (Object.keys(fallback).length === 0)
    delete view.fallback;
  else
    view.fallback = fallback;
  const breaker = { ...config.breaker, ...profile.breaker };
  if (Object.keys(breaker).length === 0)
    delete view.breaker;
  else
    view.breaker = breaker;
  return view;
}
function profileViews(config) {
  return profileNames(config).flatMap((name) => {
    const view = profileView(config, name);
    return view === null ? [] : [[name, view]];
  });
}
function plainClaudeView(config) {
  const view = { ...config, aliases: {}, slots: {} };
  delete view.breaker;
  delete view.fallback;
  return view;
}
var JUDGE_TEST_VERSION = 3;
function judgeTestProof(target, backendUrl) {
  return createHash("sha256").update(`cc-smart-dev-kit judge test ${JUDGE_TEST_VERSION}
${target}
${backendUrl}`).digest("hex").slice(0, 32);
}
function judgeTargetTested(config, target) {
  const parsed = parseTarget(target);
  if (!("target" in parsed) || parsed.target.kind !== "backend")
    return false;
  const backend = Object.hasOwn(config.backends, parsed.target.backend) ? config.backends[parsed.target.backend] : undefined;
  const proof = config.judgeTested !== undefined && Object.hasOwn(config.judgeTested, target) ? config.judgeTested[target] : undefined;
  return backend !== undefined && proof !== undefined && proof === judgeTestProof(target, backend.baseUrl);
}
function judgeTargetUsable(config, target) {
  const parsed = parseTarget(target);
  if (!("target" in parsed))
    return false;
  return parsed.target.kind === "anthropic" || judgeTargetTested(config, target);
}
function workerJudgeTargets(config) {
  const chain = Object.hasOwn(config.slots, WORKER_SLOT) ? config.slots[WORKER_SLOT] ?? [] : [];
  const targets = [];
  for (const text of chain) {
    if (!judgeTargetTested(config, text))
      continue;
    const parsed = parseTarget(text);
    if ("target" in parsed)
      targets.push(parsed.target);
  }
  return targets;
}
function judgeStandInState(config) {
  if (Object.hasOwn(config.slots, JUDGE_SLOT))
    return "chain-untested";
  if (workerJudgeTargets(config).length === 0) {
    const worker = Object.hasOwn(config.slots, WORKER_SLOT) ? config.slots[WORKER_SLOT] ?? [] : [];
    const affordable = worker.some((text) => {
      const parsed = parseTarget(text);
      return "target" in parsed && parsed.target.kind === "backend";
    });
    return affordable ? "untested" : "no-worker";
  }
  return fallbackOn(config, JUDGE_SLOT) ? "ready" : "off";
}
class ConfigError extends Error {
  name = "ConfigError";
}
function parseConfig(raw) {
  const result = gatewayConfigSchema.safeParse(raw);
  if (!result.success)
    return { error: prettifyError(result.error) };
  const config = result.data;
  if (config.effort !== undefined) {
    const effort = Object.fromEntries(Object.entries(config.effort).flatMap(([slot, pins]) => {
      const chain = Object.hasOwn(config.slots, slot) ? config.slots[slot] : undefined;
      const active = Object.fromEntries(Object.entries(pins).filter(([target]) => chain?.includes(target)));
      return Object.keys(active).length === 0 ? [] : [[slot, active]];
    }));
    if (Object.keys(effort).length === 0)
      delete config.effort;
    else
      config.effort = effort;
  }
  for (const saved of Object.values(config.kept ?? {})) {
    if (saved.effort === undefined)
      continue;
    const pins = Object.fromEntries(Object.entries(saved.effort).filter(([target]) => saved.targets.includes(target)));
    if (Object.keys(pins).length === 0)
      delete saved.effort;
    else
      saved.effort = pins;
  }
  return { config };
}
function loadConfigFile(path, platform = hostPlatform()) {
  let mode;
  try {
    mode = statSync3(path).mode;
  } catch (error) {
    throw new ConfigError(`cannot read ${path}: ${messageOf(error)}`, { cause: error });
  }
  if (!isOwnerOnly(mode, platform)) {
    throw new ConfigError(`${path} can be read by other users (mode ${(mode & 511).toString(8)}); it holds API keys. Run: chmod 600 ${path}`);
  }
  let raw;
  try {
    raw = readUserJson(path);
  } catch (error) {
    throw new ConfigError(`${path} is not valid JSON. Fix it by hand.`, { cause: error });
  }
  const parsed = parseConfig(raw);
  if ("error" in parsed)
    throw new ConfigError(`${path} is not a valid gateway config:
${parsed.error}`);
  return parsed.config;
}
function emptyConfig() {
  return {
    aliases: {},
    anthropicBaseUrl: DEFAULT_ANTHROPIC_BASE_URL,
    backends: {},
    port: DEFAULT_PORT,
    slots: {},
    timeouts: { firstByteMs: DEFAULT_FIRST_BYTE_MS },
    version: 1
  };
}
var REAL_WATCH_DEPS = { load: loadConfigFile, stat: statSync3 };
function watchConfig(path, log, deps = REAL_WATCH_DEPS) {
  let current = emptyConfig();
  let good = false;
  let seen = null;
  const refresh = () => {
    let stamp;
    try {
      const stats = deps.stat(path);
      stamp = `${stats.mtimeMs}:${stats.size}:${stats.mode}:${stats.ctimeMs}`;
    } catch (error) {
      const gone = `gone:${messageOf(error)}`;
      if (gone !== seen) {
        log(`ERROR config ${path} cannot be read (${messageOf(error)}); ${good ? "keeping the last good config" : NO_CONFIG_MEANS}`);
      }
      seen = gone;
      return;
    }
    if (stamp === seen)
      return;
    seen = stamp;
    try {
      current = deps.load(path);
      if (good)
        log(`config reloaded from ${path}`);
      good = true;
    } catch (error) {
      log(`ERROR ${messageOf(error)}
${good ? "keeping the last good config" : NO_CONFIG_MEANS}`);
    }
  };
  refresh();
  return {
    get() {
      refresh();
      return current;
    },
    loaded: () => good
  };
}

// src/gateway/hosts.ts
function ipv4Parts(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (match === null)
    return null;
  const parts = match.slice(1).map(Number);
  return parts.every((part) => part <= 255) ? parts : null;
}
function ipv6Groups(host) {
  if (!host.startsWith("[") || !host.endsWith("]"))
    return null;
  const halves = host.slice(1, -1).split("::");
  if (halves.length > 2)
    return null;
  const groupsOf = (text) => {
    if (text === "")
      return [];
    const parts = text.split(":");
    if (!parts.every((part) => /^[0-9a-f]{1,4}$/i.test(part)))
      return null;
    return parts.map((part) => Number.parseInt(part, 16));
  };
  const head = groupsOf(halves[0] ?? "");
  const tail = groupsOf(halves[1] ?? "");
  if (head === null || tail === null)
    return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1)
    return null;
  return [...head, ...Array(halves.length === 1 ? 0 : missing).fill(0), ...tail];
}
function mappedIpv4(groups) {
  if (!groups.slice(0, 5).every((group) => group === 0) || groups[5] !== 65535)
    return null;
  const high = groups[6] ?? 0;
  const low = groups[7] ?? 0;
  return [high >> 8, high & 255, low >> 8, low & 255];
}
function normalHost(hostname) {
  const lower = hostname.toLowerCase();
  return lower.endsWith(".") ? lower.slice(0, -1) : lower;
}
function isLoopbackHost(hostname) {
  const host = normalHost(hostname);
  if (host === "localhost" || host.endsWith(".localhost"))
    return true;
  const v4 = ipv4Parts(host);
  if (v4 !== null)
    return v4[0] === 127;
  const v6 = ipv6Groups(host);
  if (v6 === null)
    return false;
  const mapped = mappedIpv4(v6);
  if (mapped !== null)
    return mapped[0] === 127;
  return v6.slice(0, 7).every((group) => group === 0) && v6[7] === 1;
}
function directIfLoopback(url) {
  const parsed = URL.parse(url);
  if (parsed === null || !isLoopbackHost(parsed.hostname))
    return {};
  return { proxy: false };
}
function backendFetch(url, init, fetchImpl = (target, options) => fetch(target, options)) {
  return fetchImpl(url, { ...init, redirect: "manual", ...directIfLoopback(url) });
}

// src/gateway/plain-text.ts
var CONTROL = /[\p{Cc}\p{Cf}]/gu;
var CONTROL_BUT_LINES = /[^\P{Cc}\n\t]|\p{Cf}/gu;
function plainText(text, options = {}) {
  return text.replace(options.keepNewlines === true ? CONTROL_BUT_LINES : CONTROL, " ");
}
function cutText(text, max) {
  if (text.length <= max)
    return text;
  let end = Math.max(0, max);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 55296 && last <= 56319)
    end -= 1;
  return text.slice(0, end);
}
function oneLine(text, max, options = {}) {
  const flat = options.ascii === true ? text.replace(/\s+/g, " ").replace(/[^\x20-\x7e]/g, "?") : plainText(text).replace(/\s+/g, " ");
  const line = flat.trim();
  return line.length > max ? `${cutText(line, max)}${options.mark ?? ""}` : line;
}
function maskedTail(secret) {
  return secret.length >= 12 ? `****${secret.slice(-4)}` : "****";
}
var KNOWN_SECRET_MIN = 4;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function knownSecretForms(known) {
  const forms = new Map;
  for (const secret of known) {
    if (secret.length < KNOWN_SECRET_MIN)
      continue;
    const once = JSON.stringify(secret).slice(1, -1);
    const twice = JSON.stringify(once).slice(1, -1);
    for (const form of [secret, once, twice])
      if (!forms.has(form))
        forms.set(form, secret);
  }
  return [...forms].map(([form, secret]) => ({ form, secret })).sort((a, b) => b.form.length - a.form.length);
}
function maskSecrets(text, known = []) {
  let out = text;
  for (const { form, secret } of knownSecretForms(known)) {
    out = out.split(form).join(maskedTail(secret));
  }
  return out.replace(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g, "****@****").replace(/(\\?")([^"\\]{0,64}(?:key|token|secret|password|authorization)[^"\\]{0,64})\1(\s{0,4}):(\s{0,4})\1[^"\\]{0,512}\1/gi, "$1$2$1$3:$4$1****$1").replace(/\b(Bearer|Basic)\s{1,4}[A-Za-z0-9._~+/=-]{1,512}/gi, "$1 ****").replace(/\bsk-[A-Za-z0-9_-]{1,512}/g, (key) => `sk-${maskedTail(key)}`).replace(/(key|token|secret|password)(\W{0,3}[:=]\W{0,3})(?!\*{4}|sk-\*{4})([^\s"'`\\,;&<>(){}[\]]{4,256})/gi, (_match, name, separator, value) => `${name}${separator}${maskedTail(value)}`).replace(/[A-Za-z0-9_-]{32,512}/g, (run) => run.includes("__") || UUID.test(run) ? run : maskedTail(run));
}
function maskedLine(text, known, max, options = {}) {
  return oneLine(maskSecrets(text, known), max, options);
}

// src/gateway/prices.ts
var CLAUDE_PRICES = [
  {
    family: "fable",
    major: 5,
    minor: 2,
    price: { cacheRead: 0.2, cacheWrite: 10, input: 8, output: 40 }
  },
  {
    family: "fable",
    major: 5,
    minor: 1,
    price: { cacheRead: 0.25, cacheWrite: 12.5, input: 10, output: 50 }
  },
  {
    family: "fable",
    major: 5,
    minor: 0,
    price: { cacheRead: 1, cacheWrite: 12.5, input: 10, output: 50 }
  },
  {
    family: "opus",
    major: 5,
    minor: 6,
    price: { cacheRead: 0.2, cacheWrite: 5, input: 4, output: 20 }
  },
  {
    family: "opus",
    major: 5,
    minor: 5,
    price: { cacheRead: 0.2, cacheWrite: 5, input: 4, output: 20 }
  },
  {
    family: "opus",
    major: 5,
    minor: 0,
    price: { cacheRead: 0.5, cacheWrite: 6.25, input: 5, output: 25 }
  },
  {
    family: "opus",
    major: 4,
    minor: 8,
    price: { cacheRead: 0.5, cacheWrite: 6.25, input: 5, output: 25 }
  },
  {
    family: "opus",
    major: 4,
    minor: 7,
    price: { cacheRead: 0.5, cacheWrite: 6.25, input: 5, output: 25 }
  },
  {
    family: "opus",
    major: 4,
    minor: 6,
    price: { cacheRead: 0.5, cacheWrite: 6.25, input: 5, output: 25 }
  },
  {
    family: "opus",
    major: 4,
    minor: 5,
    price: { cacheRead: 0.5, cacheWrite: 6.25, input: 5, output: 25 }
  },
  {
    family: "opus",
    major: 4,
    minor: 1,
    price: { cacheRead: 1.5, cacheWrite: 18.75, input: 15, output: 75 }
  },
  {
    family: "opus",
    major: 4,
    minor: 0,
    price: { cacheRead: 1.5, cacheWrite: 18.75, input: 15, output: 75 }
  },
  {
    family: "sonnet",
    major: 5,
    minor: 6,
    price: { cacheRead: 0.1, cacheWrite: 2.5, input: 2, output: 10 }
  },
  {
    family: "sonnet",
    major: 5,
    minor: 5,
    price: { cacheRead: 0.1, cacheWrite: 2.5, input: 2, output: 10 }
  },
  {
    family: "sonnet",
    major: 5,
    minor: 0,
    price: { cacheRead: 0.2, cacheWrite: 2.5, input: 2, output: 10 }
  },
  {
    family: "sonnet",
    major: 4,
    minor: 6,
    price: { cacheRead: 0.3, cacheWrite: 3.75, input: 3, output: 15 }
  },
  {
    family: "sonnet",
    major: 4,
    minor: 5,
    price: { cacheRead: 0.3, cacheWrite: 3.75, input: 3, output: 15 }
  },
  {
    family: "sonnet",
    major: 4,
    minor: 0,
    price: { cacheRead: 0.3, cacheWrite: 3.75, input: 3, output: 15 }
  },
  {
    family: "haiku",
    major: 5,
    minor: 5,
    price: { cacheRead: 0.01, cacheWrite: 0.125, input: 0.1, output: 0.5 },
    overAfter: 1e5,
    over: { cacheRead: 0.05, cacheWrite: 0.625, input: 0.5, output: 2.5 }
  },
  {
    family: "haiku",
    major: 4,
    minor: 5,
    price: { cacheRead: 0.1, cacheWrite: 1.25, input: 1, output: 5 }
  },
  {
    family: "haiku",
    major: 3,
    minor: 5,
    price: { cacheRead: 0.08, cacheWrite: 1, input: 0.8, output: 4 }
  }
];
function promptTokens(tokens) {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite;
}
function priceRow(model) {
  const family = claudeFamily(model);
  const version = claudeVersion(model);
  if (family === null || version === null)
    return null;
  return CLAUDE_PRICES.find((candidate) => candidate.family === family && candidate.major === version.major && candidate.minor === version.minor) ?? null;
}
function tierOf(row, tokens) {
  return row.over !== undefined && row.overAfter !== undefined && promptTokens(tokens) > row.overAfter ? row.over : row.price;
}
function costUsd(price, tokens) {
  const usd = (tokens.input * price.input + tokens.output * price.output + tokens.cacheRead * price.cacheRead + tokens.cacheWrite * price.cacheWrite) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}
function claudeCost(model, tokens) {
  if (tokens === null)
    return null;
  const row = priceRow(model);
  if (row === null)
    return null;
  return { estimated: true, usd: costUsd(tierOf(row, tokens), tokens) };
}
function backendCost(price, tokens) {
  if (tokens === null)
    return null;
  return { estimated: false, usd: costUsd(price, tokens) };
}
function isJsonObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function priceNumber(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0)
    return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0)
      return parsed;
  }
  return null;
}
function perMillion(value) {
  return Math.round(value * 1e6 * 1e6) / 1e6;
}
function listedPrice(entry) {
  if (!isJsonObject(entry))
    return null;
  const pricing = entry.pricing;
  if (!isJsonObject(pricing))
    return null;
  const field = (name) => priceNumber(pricing[name]);
  const prompt = field("prompt");
  const completion = field("completion");
  if (prompt !== null || completion !== null) {
    if (prompt === null || completion === null)
      return null;
    return {
      cacheRead: perMillion(field("input_cache_read") ?? prompt),
      cacheWrite: perMillion(field("input_cache_write") ?? prompt),
      input: perMillion(prompt),
      output: perMillion(completion)
    };
  }
  const input = field("input");
  const output = field("output");
  if (input === null || output === null)
    return null;
  return {
    cacheRead: field("cached") ?? input,
    cacheWrite: field("cache_creation") ?? input,
    input,
    output
  };
}
function priceFromModels(models, model) {
  const entry = models.find((candidate) => candidate.id === model);
  return entry?.price ?? null;
}

// src/gateway/backends.ts
var REASON_CHARS = 120;
function isJsonObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseModelList(body) {
  if (!isJsonObject2(body) || !Array.isArray(body.data))
    return [];
  const models = [];
  for (const entry of body.data) {
    if (!isJsonObject2(entry) || typeof entry.id !== "string")
      continue;
    const context = entry.context_length;
    const price = listedPrice(entry);
    models.push({
      contextLength: typeof context === "number" ? context : null,
      id: entry.id,
      ...price === null ? {} : { price }
    });
  }
  return models;
}
async function listModels(baseUrl, apiKey, timeoutMs = 1e4, fetchImpl = (url, init) => fetch(url, init)) {
  try {
    const url = `${baseUrl}/v1/models`;
    const response = await backendFetch(url, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(timeoutMs) }, fetchImpl);
    if (!response.ok) {
      await response.body?.cancel();
      return { models: [], status: response.status };
    }
    return { models: parseModelList(await response.json()), status: response.status };
  } catch (error) {
    return { error: maskedLine(messageOf(error), [apiKey], REASON_CHARS) };
  }
}

// src/gateway/limit-state.ts
var NO_RESET_FRESH_MS = 15 * 60000;
var limitSchema = object({
  claim: string2().nullable(),
  resetsAt: number2().nullable(),
  seenAt: number2()
});
var fallbackSchema = object({
  lastAt: number2(),
  model: string2(),
  resetsAt: number2().nullable(),
  since: number2(),
  target: string2()
});
var breakerTargetSchema = object({
  status: int().nullable(),
  target: string2(),
  until: number2()
});
var breakerSchema = object({
  held: int().min(0),
  lastAt: number2(),
  since: number2(),
  targets: array(breakerTargetSchema)
});
var CHECKS_DOWN_WHY = [
  "untested",
  "no-worker",
  "off",
  "failed",
  "chain-untested",
  "chain-failed"
];
var checksDownSchema = object({
  claim: string2().nullable(),
  lastAt: number2(),
  resetsAt: number2().nullable(),
  since: number2(),
  status: int(),
  why: _enum(CHECKS_DOWN_WHY)
});
var stateSchema = object({
  breakers: record(string2(), breakerSchema).optional(),
  checksDown: record(string2(), checksDownSchema).optional(),
  fallbacks: record(string2(), fallbackSchema),
  limits: record(string2(), limitSchema),
  seenClaude: record(string2(), number2()).optional(),
  version: literal(1)
});
var SEEN_CLAUDE_MAX = 50;
function mergeSeenClaude(a, b) {
  const merged = new Map(Object.entries(a));
  for (const [id, at] of Object.entries(b))
    merged.set(id, Math.max(merged.get(id) ?? at, at));
  return Object.fromEntries([...merged].sort(([idA, atA], [idB, atB]) => atB - atA || (idA < idB ? -1 : 1)).slice(0, SEEN_CLAUDE_MAX));
}
function stateKeyFor(slot, profile) {
  return profile === null ? slot : `${profile}/${slot}`;
}
function scopeOfStateKey(key) {
  const at = key.indexOf("/");
  return at === -1 ? { profile: null, slot: key } : { profile: key.slice(0, at), slot: key.slice(at + 1) };
}
function emptyLimitState() {
  return { fallbacks: {}, limits: {}, version: 1 };
}
function formatLimitState(state) {
  return `${JSON.stringify(state, null, 2)}
`;
}
function parseLimitState(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = stateSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
var UNKNOWN_CLOCK = "an unknown time";
function formatClock(epochSec, nowMs, timeZone) {
  const at = new Date(epochSec * 1000);
  if (Number.isNaN(at.getTime()))
    return UNKNOWN_CLOCK;
  const day = (date) => new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric"
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone
  }).format(at);
  if (day(at) === day(new Date(nowMs)))
    return time;
  const date = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone
  }).format(at);
  return `${date} ${time}`;
}
function current(resetsAt, lastMs, nowMs) {
  if (resetsAt !== null)
    return resetsAt * 1000 > nowMs;
  return nowMs - lastMs < NO_RESET_FRESH_MS;
}
function currentLimits(state, nowMs) {
  return Object.entries(state.limits).filter(([, record2]) => current(record2.resetsAt, record2.seenAt, nowMs)).sort(([a], [b]) => a < b ? -1 : 1);
}
function currentBreakers(state, nowMs) {
  return Object.entries(state.breakers ?? {}).filter(([, record2]) => current(null, record2.lastAt, nowMs)).sort(([a], [b]) => a < b ? -1 : 1);
}
function currentChecksDown(state, nowMs) {
  return Object.entries(state.checksDown ?? {}).filter(([, record2]) => current(null, record2.lastAt, nowMs)).sort(([a], [b]) => a < b ? -1 : 1);
}

// src/gateway/breaker.ts
var BREAKER_MAX_HELD = 64;
var CLIENT_RETRY_AFTER_CEILING_SEC = 60;
var BREAKER_RETRY_AFTER_UNKNOWN_SEC = 30;
var BREAKER_POLL_MS = 1000;
var BREAKER_HEARTBEAT_WAIT_MS = 180000;
var BREAKER_REMINDER_MS = 10 * 60000;
var BREAKER_SHUTDOWN_RETRY_AFTER_SEC = 5;
var BREAKER_RELEASED_RETRY_AFTER_SEC = 1;
function isCapacityFailure(status) {
  return status === null || CAPACITY_STATUSES.has(status);
}
function capRetryAfter(seconds) {
  return Math.min(seconds, CLIENT_RETRY_AFTER_CEILING_SEC);
}
function clientRetryAfter(seconds) {
  if (seconds === null)
    return BREAKER_RETRY_AFTER_UNKNOWN_SEC;
  return Math.max(1, capRetryAfter(Math.ceil(seconds)));
}
function slotShortName(slot) {
  return slot.startsWith(SLOT_PREFIX) ? slot.slice(SLOT_PREFIX.length) : slot;
}
function earliestRestSeconds(failures, nowMs) {
  if (failures.length === 0)
    return null;
  const earliest = Math.min(...failures.map((failure) => failure.until));
  return Math.max(0, Math.ceil((earliest - nowMs) / 1000));
}
function describeFailures(failures, nowMs) {
  return failures.map((failure) => `${failure.target}: ${failure.reason}, until ${formatClock(Math.ceil(failure.until / 1000), nowMs)}`).join("; ");
}
function breakerChangeCommand(slot, profile) {
  const short = slotShortName(slot);
  return profile === null ? `gateway slot ${short} <targets>` : `gateway profile ${profile} slot ${short} <targets>`;
}
function breakerChangeHint(slot, profile = null, inherited = false) {
  const own = `${COMMAND} ${breakerChangeCommand(slot, profile)}`;
  if (profile === null || !inherited)
    return own;
  return `${own} (a chain of its own for this profile), or ${COMMAND} ${breakerChangeCommand(slot, null)} (the machine's chain, which this profile uses)`;
}
function breakerMessage(slot, sinceMs, failures, nowMs, profile = null, inherited = false) {
  const since = formatClock(Math.floor(sinceMs / 1000), nowMs);
  const named = failures.length === 0 ? "" : ` (${describeFailures(failures, nowMs)})`;
  const where = profile === null ? slot : `${slot} in profile ${profile}`;
  return `cc-smart-dev-kit-router: every target of ${where} is limited or down since ${since}${named}; change it: ${breakerChangeHint(slot, profile, inherited)}`;
}
function breakerAnswer(answer) {
  const retryAfter = clientRetryAfter(answer.retryAfterSec ?? earliestRestSeconds(answer.failures, answer.nowMs));
  return Response.json({
    error: {
      message: answer.message ?? breakerMessage(answer.slot, answer.sinceMs, answer.failures, answer.nowMs, answer.profile ?? null, answer.inherited ?? false),
      type: "rate_limit_error"
    },
    type: "error"
  }, { headers: { "retry-after": String(retryAfter), "x-should-retry": "true" }, status: 429 });
}
function formatDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60)
    return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h${rest}m`;
}

// src/gateway/checks-down.ts
var CAUSES = {
  "chain-failed": (record) => `your judge chain failed (HTTP ${String(record.status)})`,
  "chain-untested": () => "no target of your judge chain has passed the judge test",
  failed: (record) => `the stand-in failed too (HTTP ${String(record.status)})`,
  "no-worker": () => "the worker slot has no affordable target to stand in",
  off: () => "the judge's stand-in is switched off",
  untested: () => "no worker target has passed the judge test"
};
function checksDownCause(record) {
  return CAUSES[record.why](record);
}

// src/gateway/fallback-answer.ts
import { createHash as createHash2, randomUUID } from "crypto";
var ROUTER_THINKING_MARK = "cc-smart-dev-kit-router:thinking:";
var MARK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var MARK_ID_LENGTH = 36;
function routerSignature(own) {
  return carrying(`${ROUTER_THINKING_MARK}${randomUUID()}`, own);
}
function carrying(mark, own) {
  return own === undefined ? mark : `${mark}:${own}`;
}
function backendSignatureOf(signature) {
  if (!signature.startsWith(ROUTER_THINKING_MARK))
    return;
  const rest = signature.slice(ROUTER_THINKING_MARK.length);
  if (!MARK_ID.test(rest.slice(0, MARK_ID_LENGTH)))
    return null;
  if (rest.length === MARK_ID_LENGTH || rest[MARK_ID_LENGTH] !== ":")
    return null;
  return { own: rest.slice(MARK_ID_LENGTH + 1) };
}
var DROPPED_BLOCKS = new Set(["redacted_thinking"]);
var TOOL_USE_ID = /^[a-zA-Z0-9_-]+$/;
var EMPTY_ANSWER_TEXT = "(The fallback model answered with thinking only.)";
function isJsonObject3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isRouterThinking(block) {
  return isJsonObject3(block) && block.type === "thinking" && typeof block.signature === "string" && block.signature.startsWith(ROUTER_THINKING_MARK);
}
function holdsRouterMark(bytes) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(ROUTER_THINKING_MARK);
}
function withoutRouterThinking(body) {
  const messages = body.messages;
  if (!Array.isArray(messages))
    return { body, filled: 0, removed: 0 };
  let removed = 0;
  let filled = 0;
  const out = messages.map((message, at) => {
    if (!isJsonObject3(message) || message.role !== "assistant")
      return message;
    if (!Array.isArray(message.content))
      return message;
    const content = message.content.filter((block) => !isRouterThinking(block));
    if (content.length === message.content.length)
      return message;
    removed += message.content.length - content.length;
    if (content.length === 0 && at < messages.length - 1) {
      filled += 1;
      content.push({ text: EMPTY_ANSWER_TEXT, type: "text" });
    }
    return { ...message, content };
  });
  if (removed === 0)
    return { body, filled, removed };
  return { body: { ...body, messages: out }, filled, removed };
}
function thinkingForBackend(body) {
  const messages = body.messages;
  if (!Array.isArray(messages))
    return { bare: 0, body, restored: 0 };
  let restored = 0;
  let bare = 0;
  const out = messages.map((message) => {
    if (!isJsonObject3(message) || message.role !== "assistant")
      return message;
    if (!Array.isArray(message.content))
      return message;
    let changed = false;
    const content = message.content.map((block) => {
      if (!isJsonObject3(block) || !isRouterThinking(block))
        return block;
      changed = true;
      const carried = backendSignatureOf(String(block.signature));
      if (carried) {
        restored += 1;
        return { ...block, signature: carried.own };
      }
      bare += 1;
      const { signature: _mark, ...unsigned } = block;
      return unsigned;
    });
    return changed ? { ...message, content } : message;
  });
  if (restored === 0 && bare === 0)
    return { bare, body, restored };
  return { bare, body: { ...body, messages: out }, restored };
}
function safeToolUseId(id) {
  if (TOOL_USE_ID.test(id))
    return id;
  return `toolu_cc-smart-dev-kit_${createHash2("sha256").update(id).digest("hex").slice(0, 24)}`;
}
function noChanges() {
  return { ids: 0, marked: 0, redacted: 0 };
}
function changedAny(changes) {
  return changes.ids > 0 || changes.marked > 0 || changes.redacted > 0;
}
function withSafeId(block, changes) {
  if (block.type !== "tool_use" || typeof block.id !== "string")
    return block;
  const id = safeToolUseId(block.id);
  if (id === block.id)
    return block;
  changes.ids += 1;
  return { ...block, id };
}
function isDropped(block) {
  return isJsonObject3(block) && typeof block.type === "string" && DROPPED_BLOCKS.has(block.type);
}
function cleanFallbackMessage(message) {
  const changes = noChanges();
  if (!isJsonObject3(message) || !Array.isArray(message.content))
    return { changes, message };
  const content = [];
  for (const block of message.content) {
    if (isDropped(block)) {
      changes.redacted += 1;
      continue;
    }
    if (isJsonObject3(block) && block.type === "thinking") {
      changes.marked += 1;
      const own = typeof block.signature === "string" ? block.signature : undefined;
      content.push({ ...block, signature: routerSignature(own) });
      continue;
    }
    content.push(isJsonObject3(block) ? withSafeId(block, changes) : block);
  }
  if (!changedAny(changes))
    return { changes, message };
  if (content.length === 0)
    content.push({ text: EMPTY_ANSWER_TEXT, type: "text" });
  return { changes, message: { ...message, content } };
}
function eventText(name, data) {
  return `event: ${name}
data: ${JSON.stringify(data)}

`;
}
function eventEnd(text) {
  const match = /\r?\n\r?\n/.exec(text);
  return match === null ? -1 : match.index + match[0].length;
}
function parseEvent(text) {
  let name = null;
  const data = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === "" || line.startsWith(":"))
      continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event")
      name = value;
    if (field === "data")
      data.push(value);
  }
  return { data: data.length === 0 ? null : data.join(`
`), name };
}
function cleanFallbackStream(onDone = () => {
  return;
}) {
  const decoder = new TextDecoder;
  const encoder = new TextEncoder;
  const changes = noChanges();
  const dropped = new Set;
  const thinking = new Map;
  let kept = 0;
  let filled = false;
  let buffer = "";
  const renumber = (index) => {
    let below = 0;
    for (const gone of dropped)
      if (gone < index)
        below += 1;
    return index - below;
  };
  const clean = (text) => {
    const { data, name } = parseEvent(text);
    if (data === null)
      return text;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return text;
    }
    if (!isJsonObject3(event) || typeof event.type !== "string")
      return text;
    const label = name ?? event.type;
    if (event.type === "message_delta" || event.type === "message_stop") {
      if (kept > 0 || dropped.size === 0 || filled)
        return text;
      filled = true;
      return [
        eventText("content_block_start", {
          content_block: { text: "", type: "text" },
          index: 0,
          type: "content_block_start"
        }),
        eventText("content_block_delta", {
          delta: { text: EMPTY_ANSWER_TEXT, type: "text_delta" },
          index: 0,
          type: "content_block_delta"
        }),
        eventText("content_block_stop", { index: 0, type: "content_block_stop" }),
        text
      ].join("");
    }
    const isBlock = event.type === "content_block_start" || event.type === "content_block_delta" || event.type === "content_block_stop";
    if (!isBlock || typeof event.index !== "number")
      return text;
    const index = event.index;
    const next = renumber(index);
    if (event.type === "content_block_start") {
      const block = event.content_block;
      if (isDropped(block)) {
        dropped.add(index);
        changes.redacted += 1;
        return "";
      }
      kept += 1;
      if (isJsonObject3(block) && block.type === "thinking") {
        const mark = routerSignature();
        thinking.set(index, { mark, own: "" });
        changes.marked += 1;
        return eventText(label, {
          ...event,
          content_block: { ...block, signature: mark },
          index: next
        });
      }
      const safe = isJsonObject3(block) ? withSafeId(block, changes) : block;
      if (next === index && safe === block)
        return text;
      return eventText(label, { ...event, content_block: safe, index: next });
    }
    if (dropped.has(index))
      return "";
    const open = thinking.get(index);
    if (open !== undefined && event.type === "content_block_delta") {
      const delta = event.delta;
      if (isJsonObject3(delta) && delta.type === "signature_delta") {
        if (typeof delta.signature === "string")
          open.own = delta.signature;
        return "";
      }
    }
    const passed = next === index ? text : eventText(label, { ...event, index: next });
    if (open === undefined || event.type !== "content_block_stop")
      return passed;
    thinking.delete(index);
    return eventText("content_block_delta", {
      delta: { signature: carrying(open.mark, open.own), type: "signature_delta" },
      index: next,
      type: "content_block_delta"
    }) + passed;
  };
  const drain = (controller) => {
    for (;; ) {
      const end = eventEnd(buffer);
      if (end === -1)
        return;
      const out = clean(buffer.slice(0, end));
      buffer = buffer.slice(end);
      if (out !== "")
        controller.enqueue(encoder.encode(out));
    }
  };
  return new TransformStream({
    flush(controller) {
      buffer += decoder.decode();
      drain(controller);
      if (buffer !== "")
        controller.enqueue(encoder.encode(buffer));
      onDone(changes);
    },
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      drain(controller);
    }
  });
}
function decoding(encoding) {
  switch (encoding.trim().toLowerCase()) {
    case "":
    case "identity":
      return "identity";
    case "gzip":
    case "x-gzip":
      return "gzip";
    case "deflate":
      return "deflate";
    case "br":
      return "brotli";
    case "zstd":
      return "zstd";
    default:
      return null;
  }
}
function cleanFallbackResponse(response, onChanged) {
  if (!response.ok || response.body === null)
    return { note: null, response };
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  const stream = type.includes("text/event-stream");
  if (!stream && !type.includes("json"))
    return { note: null, response };
  const encoding = response.headers.get("content-encoding") ?? "";
  const format = decoding(encoding);
  if (format === null) {
    return {
      note: `its answer is "${encoding.slice(0, 40)}" encoded, which the router cannot read: its thinking blocks were not marked as the router's`,
      response
    };
  }
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  const plain = format === "identity" ? response.body : response.body.pipeThrough(new DecompressionStream(format));
  const report = (changes) => {
    if (changedAny(changes))
      onChanged(changes);
  };
  const init = { headers, status: response.status, statusText: response.statusText };
  if (stream) {
    return {
      note: null,
      response: new Response(plain.pipeThrough(cleanFallbackStream(report)), init)
    };
  }
  const cleaned = new Response(plain).arrayBuffer().then((bytes) => {
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return new Uint8Array(bytes);
    }
    const result = cleanFallbackMessage(parsed);
    report(result.changes);
    return changedAny(result.changes) ? new TextEncoder().encode(JSON.stringify(result.message)) : new Uint8Array(bytes);
  });
  const body = new ReadableStream({
    async pull(controller) {
      controller.enqueue(await cleaned);
      controller.close();
    }
  });
  return { note: null, response: new Response(body, init) };
}

// src/gateway/limit-end.ts
function recordsEndedBy(answerModel, headers, limits) {
  const hasRoom = (window) => {
    const value = headers.get(`anthropic-ratelimit-unified-${window}-utilization`);
    if (value === null || value.trim() === "")
      return false;
    const utilization = Number(value);
    return Number.isFinite(utilization) && utilization >= 0 && utilization < 1;
  };
  return Object.entries(limits).filter(([model, record]) => {
    if (model === answerModel || record.claim === null)
      return true;
    switch (record.claim) {
      case "five_hour":
        return hasRoom("5h");
      case "seven_day":
        return hasRoom("7d");
      case "seven_day_opus":
        return claudeFamily(answerModel) === "opus";
      case "seven_day_sonnet":
        return claudeFamily(answerModel) === "sonnet";
      default:
        return false;
    }
  }).map(([model]) => model);
}

// src/gateway/listen.ts
import { mkdtempSync, rmSync as rmSync2 } from "fs";
import net from "net";
import { tmpdir } from "os";
import { join as join3 } from "path";
var SD_LISTEN_FDS_START = 3;
var LISTEN_VARS = ["LISTEN_PID", "LISTEN_FDS", "LISTEN_FDNAMES"];
function inheritedListenFd(env, pid) {
  const listenPid = env.LISTEN_PID;
  const count = env.LISTEN_FDS;
  if (listenPid === undefined || count === undefined)
    return null;
  if (Number(listenPid) !== pid)
    return null;
  const fds = Number(count);
  if (!Number.isInteger(fds) || fds < 1)
    return null;
  if (fds !== 1) {
    throw new Error(`systemd passed ${fds} sockets (LISTEN_FDS); cc-smart-dev-kit-router takes one`);
  }
  return SD_LISTEN_FDS_START;
}
function innerSocketPath(env, pid) {
  const runtime = env.RUNTIME_DIRECTORY?.split(":")[0];
  if (runtime) {
    const path = join3(runtime, `router-${pid}.sock`);
    rmSync2(path, { force: true });
    return { cleanup: () => rmSync2(path, { force: true }), path };
  }
  const dir = mkdtempSync(join3(tmpdir(), "cc-smart-dev-kit-router-"));
  return {
    cleanup: () => rmSync2(dir, { force: true, recursive: true }),
    path: join3(dir, "router.sock")
  };
}
var IDLE_GRACE_MS = 500;
function relay(entry, path, log, changed) {
  const { client } = entry;
  const endedFirst = () => {
    client.off("data", firstByte);
    client.destroy();
  };
  const firstByte = (first) => {
    client.off("end", endedFirst);
    client.pause();
    entry.state = "connecting";
    const inner = net.connect({ path });
    inner.once("connect", () => {
      entry.state = "relaying";
      changed();
    });
    inner.on("error", (error) => {
      if (entry.state === "connecting") {
        log(`WARN relay: cannot reach the router's own server at ${path}: ${error.message}`);
      }
      client.destroy();
    });
    inner.once("close", (hadError) => {
      if (hadError || client.writableFinished) {
        client.destroy();
        return;
      }
      client.once("finish", () => client.destroy());
      client.end();
    });
    client.once("close", () => inner.destroy());
    inner.write(first);
    client.pipe(inner, { end: false });
    inner.pipe(client);
  };
  client.once("data", firstByte);
  client.once("end", endedFirst);
  client.resume();
}
function listenOnFd(fd, inner, log) {
  const tracked = new Set;
  let draining = false;
  let graceOver = false;
  const connectedWaiters = [];
  const closedWaiters = [];
  const changed = () => {
    if (!draining)
      return;
    const pending = [...tracked].some((entry) => entry.state !== "relaying");
    if (graceOver && !pending)
      for (const done of connectedWaiters.splice(0))
        done();
    if (tracked.size === 0)
      for (const done of closedWaiters.splice(0))
        done();
  };
  const server = net.createServer({ allowHalfOpen: true, pauseOnConnect: true }, (client) => {
    const entry = { client, state: "waiting" };
    tracked.add(entry);
    client.setNoDelay(true);
    client.on("error", () => client.destroy());
    client.once("close", () => {
      tracked.delete(entry);
      changed();
    });
    inner.then((path) => {
      if (!client.destroyed)
        relay(entry, path, log, changed);
    }, () => client.destroy());
  });
  const drain = () => {
    if (!draining) {
      draining = true;
      server.close();
      setTimeout(() => {
        graceOver = true;
        for (const entry of tracked)
          if (entry.state === "waiting")
            entry.client.destroy();
        changed();
      }, IDLE_GRACE_MS);
    }
    const connected = new Promise((resolve) => connectedWaiters.push(resolve));
    const closed = new Promise((resolve) => closedWaiters.push(resolve));
    changed();
    return { closed, connected };
  };
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ fd }, () => {
      server.off("error", reject);
      server.on("error", (error) => log(`WARN relay: the socket's server: ${error.message}`));
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error(`file descriptor ${fd} is not a TCP listening socket`));
        return;
      }
      resolve({ drain, port: address.port, server });
    });
  });
}
function serveUnix(path, fetch2) {
  const options = { fetch: fetch2, unix: path };
  Object.assign(options, { idleTimeout: 0 });
  return Bun.serve(options);
}

// src/gateway/message-paths.ts
function messagePathKind(path) {
  const [pathname = ""] = path.split("?", 1);
  const [root, version, resource, ...rest] = pathname.split("/");
  if (root !== "" || version !== "v1" || resource !== "messages")
    return "other";
  const [first, second, third] = rest;
  if (rest.length === 0)
    return "messages";
  if (first === "batches")
    return "other";
  if (rest.length === 1 && first === "count_tokens")
    return "count-tokens";
  if (rest.length === 1 && first === "evaluate_safeguards")
    return "safeguards";
  if (rest.length === 3 && first === "threads" && second !== "" && third === "messages") {
    return "thread-messages";
  }
  return "other-messages";
}
function pathWithoutIds(path) {
  return path.split("/").map((part, at) => at > 2 && /\d/.test(part) ? "{id}" : part).join("/");
}
function isModelCall(path) {
  const kind = messagePathKind(path);
  return kind === "messages" || kind === "thread-messages";
}

// src/gateway/refusal.ts
var REFUSAL_STATUS = 424;
var LENGTH_REFUSAL = /too long|too large|too many tokens|token limit|exceeds? (?:the |this )?(?:model'?s? )?(?:maximum )?(?:context|token)|(?:maximum|max) context|context (?:length|window|limit)/i;
function isLengthRefusal(reason) {
  return LENGTH_REFUSAL.test(reason);
}
function isRefusalStatus(status) {
  return status === 400 || status === 422;
}
function errorBody(status, message, headers) {
  return Response.json({ error: { message, type: "invalid_request_error" }, type: "error" }, { headers, status });
}
function backendRefusal(label, status, reason) {
  if (isLengthRefusal(reason)) {
    return errorBody(400, `prompt is too long: ${label} refused this conversation as too long for it (HTTP ${status}: ${reason}). Put a target with a larger window first in the slot: ${COMMAND} gateway slot <slot> <targets>`, { "x-should-retry": "false" });
  }
  return errorBody(REFUSAL_STATUS, `cc-smart-dev-kit-router: ${label} refused this request (HTTP ${status}): ${reason}`, { "x-should-retry": "false" });
}

// src/gateway/safety-checks.ts
var SAFETY_CHECK_DAYS = 30;
var countSchema = object({
  cacheRead: number2(),
  cacheWrite: number2(),
  checks: number2(),
  input: number2(),
  output: number2()
});
var daySchema = object({
  anthropic: countSchema,
  checks: number2(),
  fallback: countSchema
});
var stateSchema2 = object({
  days: record(string2(), daySchema),
  version: literal(1)
});
function emptySafetyChecks() {
  return { days: {}, version: 1 };
}
function formatSafetyCheckState(state) {
  return `${JSON.stringify(state, null, 2)}
`;
}
function parseSafetyCheckState(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = stateSchema2.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
function localDay(ms, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric"
  }).format(new Date(ms));
}
function dayRecord(state, day) {
  const existing = state.days[day];
  if (existing !== undefined)
    return existing;
  const fresh = {
    anthropic: { cacheRead: 0, cacheWrite: 0, checks: 0, input: 0, output: 0 },
    checks: 0,
    fallback: { cacheRead: 0, cacheWrite: 0, checks: 0, input: 0, output: 0 }
  };
  state.days[day] = fresh;
  return fresh;
}
function pruneSafetyChecks(state, keep = SAFETY_CHECK_DAYS) {
  const days = Object.keys(state.days).sort();
  for (const day of days.slice(0, Math.max(0, days.length - keep)))
    delete state.days[day];
}
function recordSafetyCheck(state, day, side) {
  const record2 = dayRecord(state, day);
  record2.checks += 1;
  if (side !== null)
    record2[side].checks += 1;
  pruneSafetyChecks(state);
}
function addCheckTokens(state, day, side, tokens) {
  const count = state.days[day]?.[side];
  if (count === undefined)
    return;
  count.cacheRead += tokens.cacheRead;
  count.cacheWrite += tokens.cacheWrite;
  count.input += tokens.input;
  count.output += tokens.output;
}
function isJsonObject4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function tokenCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return null;
  return Math.round(value);
}
function tokensOf(usage) {
  if (!isJsonObject4(usage))
    return null;
  const input = tokenCount(usage.input_tokens);
  const output = tokenCount(usage.output_tokens);
  const cacheRead = tokenCount(usage.cache_read_input_tokens);
  const cacheWrite = tokenCount(usage.cache_creation_input_tokens);
  if (input === null && output === null && cacheRead === null && cacheWrite === null)
    return null;
  return {
    cacheRead: cacheRead ?? 0,
    cacheWrite: cacheWrite ?? 0,
    input: input ?? 0,
    output: output ?? 0
  };
}
var CHECK_USAGE_MAX_BYTES = 256 * 1024;
var EVENT_MAX_CHARS = 64 * 1024;
var EMPTY_TOKENS = { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 };
function nextEventEnd(text) {
  const lf = text.indexOf(`

`);
  const crlf = text.indexOf(`\r
\r
`);
  if (crlf !== -1 && (lf === -1 || crlf < lf))
    return { at: crlf, length: 4 };
  return lf === -1 ? null : { at: lf, length: 2 };
}

class AnswerUsageReader {
  decoder = new TextDecoder;
  streaming;
  partial = "";
  body = "";
  tooBig = false;
  start = null;
  failure = null;
  stopped = false;
  outcome() {
    return this.failure ?? (this.streaming && !this.stopped ? "stream_error" : null);
  }
  noteOutcome(value) {
    if (!isJsonObject4(value))
      return;
    if (value.type === "message_stop")
      this.stopped = true;
    if (value.type === "error")
      this.failure = "stream_error";
    else if (this.failure === null && (value.stop_reason === "refusal" || isJsonObject4(value.delta) && value.delta.stop_reason === "refusal" || isJsonObject4(value.message) && value.message.stop_reason === "refusal"))
      this.failure = "refused";
  }
  delta = {};
  constructor(streaming) {
    this.streaming = streaming;
  }
  push(chunk) {
    if (this.streaming) {
      this.partial += this.decoder.decode(chunk, { stream: true });
      this.scan();
      return;
    }
    if (this.tooBig)
      return;
    this.body += this.decoder.decode(chunk, { stream: true });
    if (this.body.length > CHECK_USAGE_MAX_BYTES) {
      this.tooBig = true;
      this.body = "";
    }
  }
  tokens() {
    if (!this.streaming) {
      if (this.tooBig)
        return null;
      this.body += this.decoder.decode();
      let parsed;
      try {
        parsed = JSON.parse(this.body);
      } catch {
        return null;
      }
      this.noteOutcome(parsed);
      return tokensOf(isJsonObject4(parsed) ? parsed.usage : undefined);
    }
    this.partial += this.decoder.decode();
    this.scan();
    if (this.partial.trim() !== "")
      this.readEvent(this.partial);
    this.partial = "";
    if (this.start === null && Object.keys(this.delta).length === 0)
      return null;
    const start = this.start ?? EMPTY_TOKENS;
    return {
      cacheRead: this.delta.cacheRead ?? start.cacheRead,
      cacheWrite: this.delta.cacheWrite ?? start.cacheWrite,
      input: this.delta.input ?? start.input,
      output: this.delta.output ?? start.output
    };
  }
  scan() {
    for (;; ) {
      const end = nextEventEnd(this.partial);
      if (end === null)
        break;
      const event = this.partial.slice(0, end.at);
      this.partial = this.partial.slice(end.at + end.length);
      this.readEvent(event);
    }
    if (this.partial.length > EVENT_MAX_CHARS)
      this.partial = "";
  }
  mergeDelta(usage) {
    if (!isJsonObject4(usage))
      return;
    const named = [
      ["cacheRead", usage.cache_read_input_tokens],
      ["cacheWrite", usage.cache_creation_input_tokens],
      ["input", usage.input_tokens],
      ["output", usage.output_tokens]
    ];
    for (const [field, value] of named) {
      const count = tokenCount(value);
      if (count !== null)
        this.delta[field] = count;
    }
  }
  readEvent(block) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice("data:".length).replace(/^ /, "")).join(`
`);
    if (data === "")
      return;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (!isJsonObject4(event))
      return;
    this.noteOutcome(event);
    if (event.type === "message_start" && isJsonObject4(event.message)) {
      this.start = tokensOf(event.message.usage) ?? this.start;
    }
    if (event.type === "message_delta")
      this.mergeDelta(event.usage);
  }
}

// src/gateway/server-tools.ts
import { randomUUID as randomUUID2 } from "crypto";

// src/mcp/names.ts
var TAVILY_SERVER_NAME = "tavily-websearch";

// src/gateway/server-tools.ts
var ANTHROPIC_SERVER_TOOL_PREFIXES = ["web_search_", "web_fetch_"];
function anthropicServerTool(body) {
  if (!Array.isArray(body.tools))
    return null;
  for (const tool of body.tools) {
    if (typeof tool !== "object" || tool === null || !("type" in tool))
      continue;
    if (typeof tool.type !== "string")
      continue;
    const type = tool.type;
    const prefix = ANTHROPIC_SERVER_TOOL_PREFIXES.find((start) => type.startsWith(start));
    if (prefix !== undefined)
      return prefix.slice(0, -1);
  }
  return null;
}
function claudeUnavailableWords(status, limit) {
  if (limit !== null) {
    const claim = limit.claim === null ? "" : ` (${limit.claim})`;
    const reset = limit.resetsAt === null ? "the reset time is not known" : `it resets at ${new Date(limit.resetsAt * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    return `is at its usage limit${claim}; ${reset}`;
  }
  return status === null ? "could not be reached (no answer came)" : `could not answer now (HTTP ${status})`;
}
function claudeSearchNotice(tool, why) {
  return `The ${COMMAND} router answered this ${tool} request, not Anthropic: ${tool} runs on Claude, and Claude ${why}. Use the Tavily MCP server instead (its tools are named mcp__${TAVILY_SERVER_NAME}__\u2026), if it is set up.`;
}
function routerMessageId() {
  return `msg_router_${randomUUID2().replaceAll("-", "")}`;
}
function searchMessageAnswer(model, text) {
  return JSON.stringify({
    content: [{ text, type: "text" }],
    id: routerMessageId(),
    model: typeof model === "string" ? model : "unknown",
    role: "assistant",
    stop_reason: "end_turn",
    stop_sequence: null,
    type: "message",
    usage: { input_tokens: 0, output_tokens: 0 }
  });
}
function searchStreamAnswer(model, text) {
  const message = {
    content: [],
    id: routerMessageId(),
    model: typeof model === "string" ? model : "unknown",
    role: "assistant",
    stop_reason: null,
    stop_sequence: null,
    type: "message",
    usage: { input_tokens: 0, output_tokens: 0 }
  };
  const event = (name, data) => `event: ${name}
data: ${JSON.stringify(data)}

`;
  return [
    event("message_start", { message, type: "message_start" }),
    event("content_block_start", {
      content_block: { text: "", type: "text" },
      index: 0,
      type: "content_block_start"
    }),
    event("content_block_delta", {
      delta: { text, type: "text_delta" },
      index: 0,
      type: "content_block_delta"
    }),
    event("content_block_stop", { index: 0, type: "content_block_stop" }),
    event("message_delta", {
      delta: { stop_reason: "end_turn", stop_sequence: null },
      type: "message_delta",
      usage: { output_tokens: 0 }
    }),
    event("message_stop", { type: "message_stop" })
  ].join("");
}

// src/gateway/target-label.ts
var SERVER_TOOL_TARGET_PREFIXES = [
  "anthropic (server tool ",
  "router (server tool "
];
function serverToolTarget(tool, routerStatus) {
  return routerStatus === undefined ? `${SERVER_TOOL_TARGET_PREFIXES[0]}${tool})` : `${SERVER_TOOL_TARGET_PREFIXES[1]}${tool}; anthropic ${routerStatus ?? "did not answer"})`;
}

// src/gateway/threads.ts
var THREAD_UNSUPPORTED_CODE = "thread_unsupported_request";
var THREAD_REFUSAL_MESSAGE = "cc-smart-dev-kit-router: this gateway target keeps no thread: resend the whole conversation";
function threadUnsupportedRefusal() {
  return Response.json({
    error: {
      details: { error_code: THREAD_UNSUPPORTED_CODE },
      message: THREAD_REFUSAL_MESSAGE,
      type: "invalid_request_error"
    },
    type: "error"
  }, { status: 400 });
}
function threadType(body) {
  const thread = body.thread;
  if (typeof thread !== "object" || thread === null || Array.isArray(thread))
    return;
  return thread.type;
}
function isThreadCreate(body) {
  return threadType(body) === "create";
}
function isThreadTurn(path, body) {
  return messagePathKind(path) === "thread-messages" || threadType(body) === "continue";
}
var THREAD_MODELS_MAX = 1000;
function threadModels(max = THREAD_MODELS_MAX) {
  const made = new Map;
  return {
    madeOn: (thread) => made.get(thread),
    record(thread, model) {
      made.delete(thread);
      made.set(thread, model);
      const [oldest] = made.keys();
      if (made.size > max && oldest !== undefined)
        made.delete(oldest);
    }
  };
}

// src/gateway/router.ts
var FALLBACK_SAVE_EVERY_MS = 60000;
var TOO_LONG = /context|too long|too large|too many tokens|token limit|payload/i;
var UNSUPPORTED = /unsupported|not supported|unknown (?:content|block|type)|invalid (?:content|block) type|image|document|server_tool|web_search|web_fetch|tool_reference/i;
var BAD_SIGNATURE = "Invalid `signature`";
var NO_HEADERS_IN_TIME = "no response headers in time";
var NO_EVENT_IN_TIME = "no event in time (only heartbeats)";
var HEALTH_PATH = "/__cc-smart-dev-kit/health";
var ROUTER_FEATURES = ["profiles", "claude-slot-aliases", "message-paths"];
var NAMED_PATHS_MAX = 50;
var RECENT_MAX = 200;
var PRICE_REFRESH_MS = 6 * 60 * 60 * 1000;
var SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/;
function sessionIdOf(headers, header = "x-claude-code-session-id") {
  const value = (headers.get(header) ?? "").trim();
  return SESSION_ID.test(value) ? value : null;
}
var HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
]);
var BACKEND_HEADER_ALLOW_LIST = [
  "accept",
  "anthropic-version",
  "content-type",
  "user-agent",
  "x-claude-code-session-id"
];
var NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);
function anthropicError(status, type, message) {
  return Response.json({ error: { message, type }, type: "error" }, { status });
}
function backendKeyRefused(label, backend, status, resendSafe = true) {
  return Response.json({
    error: {
      message: `cc-smart-dev-kit-router: ${label} refused the key the gateway config holds for ${backend} (HTTP ${status}${status === 403 ? ": the key, or what it may reach, such as a provider connection it is not allowed to use" : ""}). Your Claude login is not the problem. Check it: ${COMMAND} gateway check`,
      type: "invalid_request_error"
    },
    type: "error"
  }, { headers: { "x-should-retry": "false" }, status: resendSafe ? REFUSAL_STATUS : 400 });
}
function droppedHeaders(headers) {
  const dropped = new Set(HOP_BY_HOP);
  for (const name of (headers.get("connection") ?? "").split(",")) {
    const trimmed = name.trim().toLowerCase();
    if (trimmed !== "")
      dropped.add(trimmed);
  }
  return dropped;
}
function anthropicRequestHeaders(client) {
  const dropped = droppedHeaders(client);
  dropped.add("host");
  dropped.add("content-length");
  const out = new Headers;
  client.forEach((value, name) => {
    if (!dropped.has(name) && !name.startsWith("proxy-"))
      out.append(name, value);
  });
  return out;
}
function backendRequestHeaders(client, apiKey) {
  const out = new Headers;
  for (const name of BACKEND_HEADER_ALLOW_LIST) {
    const value = client.get(name);
    if (value !== null)
      out.set(name, value);
  }
  if (!out.has("content-type"))
    out.set("content-type", "application/json");
  out.set("accept-encoding", "identity");
  out.set("authorization", `Bearer ${apiKey}`);
  return out;
}
function retryAfterSeconds(value, nowMs) {
  const trimmed = (value ?? "").trim();
  if (trimmed === "")
    return null;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds))
    return seconds < 0 ? null : Math.ceil(seconds);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at))
    return null;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}
function responseHeaders(upstream, normalizeRetryAfterAt) {
  const dropped = droppedHeaders(upstream);
  const out = new Headers;
  upstream.forEach((value, name) => {
    if (dropped.has(name) || name.startsWith("proxy-"))
      return;
    if (name === "retry-after" && normalizeRetryAfterAt !== null) {
      const seconds = retryAfterSeconds(value, normalizeRetryAfterAt);
      if (seconds !== null)
        out.set(name, String(capRetryAfter(seconds)));
      return;
    }
    out.append(name, value);
  });
  return out;
}
function sseScanner() {
  let buffer = "";
  let event = null;
  let data = [];
  let fields = false;
  let decided = "";
  const decide = () => {
    const name = event ?? "message";
    decided = data.join(`
`);
    if (name === "error")
      return "error";
    if (name === "ping")
      return null;
    try {
      const parsed = JSON.parse(data.join(`
`));
      if (typeof parsed === "object" && parsed !== null && "type" in parsed && parsed.type === "error") {
        return "error";
      }
    } catch {}
    return "event";
  };
  return {
    decidedData: () => decided,
    push(text) {
      buffer += text;
      for (;; ) {
        const end = buffer.indexOf(`
`);
        if (end === -1)
          return null;
        const line = buffer.slice(0, end).replace(/\r$/, "");
        buffer = buffer.slice(end + 1);
        if (line === "") {
          const verdict = fields ? decide() : null;
          if (verdict !== null)
            return verdict;
          event = null;
          data = [];
          fields = false;
          continue;
        }
        if (line.startsWith(":"))
          continue;
        fields = true;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event")
          event = value;
        if (field === "data")
          data.push(value);
      }
    }
  };
}
function printable(text, max = 120) {
  return oneLine(text, max, { ascii: true });
}
var SNIPPET_MAX = 300;
var SNIPPET_READ_BYTES = 2048;
var KEY_CHARACTER = /[A-Za-z0-9_-]/;
function snippetText(bytes, known) {
  const cut = bytes.length > SNIPPET_READ_BYTES;
  let text = new TextDecoder().decode(cut ? bytes.subarray(0, SNIPPET_READ_BYTES) : bytes);
  if (cut) {
    let end = text.length;
    while (end > 0 && KEY_CHARACTER.test(text.charAt(end - 1)))
      end -= 1;
    text = text.slice(0, end);
  }
  return maskedLine(text, known, SNIPPET_MAX, { ascii: true });
}
function decompressionFormat(encoding) {
  switch (encoding.trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return "gzip";
    case "deflate":
      return "deflate";
    case "br":
      return "brotli";
    case "zstd":
      return "zstd";
    default:
      return null;
  }
}
function toolSearchForBackend(body) {
  const referenced = new Set;
  const out = { ...body };
  const messages = body.messages;
  if (Array.isArray(messages)) {
    out.messages = messages.map((message) => {
      if (!isJsonObject5(message) || !Array.isArray(message.content))
        return message;
      const content = message.content.map((block) => {
        if (!isJsonObject5(block) || block.type !== "tool_result")
          return block;
        const inner = block.content;
        if (!Array.isArray(inner))
          return block;
        return {
          ...block,
          content: inner.map((part) => {
            if (!isJsonObject5(part) || part.type !== "tool_reference")
              return part;
            const name = part.tool_name;
            if (typeof name !== "string")
              return part;
            referenced.add(name);
            return { text: `Tool loaded: ${name}`, type: "text" };
          })
        };
      });
      return { ...message, content };
    });
  }
  const tools = body.tools;
  if (Array.isArray(tools)) {
    out.tools = tools.flatMap((tool) => {
      if (!isJsonObject5(tool) || tool.defer_loading !== true)
        return [tool];
      const name = tool.name;
      if (typeof name !== "string" || !referenced.has(name))
        return [];
      const loaded = { ...tool };
      delete loaded.defer_loading;
      return [loaded];
    });
  }
  return out;
}
function reasoningOffForBackend(body, options = {}) {
  const thinking = body.thinking;
  const off = isJsonObject5(thinking) ? thinking.type === "disabled" : thinking === undefined && options.absentIsOff === true;
  if (!off)
    return body;
  const outputConfig = isJsonObject5(body.output_config) ? body.output_config : {};
  if (outputConfig.effort !== undefined)
    return body;
  return { ...body, output_config: { ...outputConfig, effort: "none" } };
}
function effortPinForBackend(body, pin) {
  if (pin === undefined)
    return body;
  const outputConfig = isJsonObject5(body.output_config) ? body.output_config : {};
  return { ...body, output_config: { ...outputConfig, effort: pin } };
}
var CLAUDE_TARGET_RULES = {
  fable: [
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: false,
        sampling: true,
        thinkingOff: "left out"
      },
      since: { major: 5, minor: 0 }
    },
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: true,
        sampling: true,
        thinkingOff: "left out"
      },
      since: { major: 5, minor: 1 }
    }
  ],
  haiku: [
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: false,
        sampling: true,
        thinkingOff: null
      },
      since: { major: 4, minor: 7 }
    },
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: false,
        sampling: true,
        thinkingOff: "capped"
      },
      since: { major: 5, minor: 5 }
    }
  ],
  opus: [
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: false,
        sampling: true,
        thinkingOff: null
      },
      since: { major: 4, minor: 7 }
    },
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: false,
        sampling: true,
        thinkingOff: "capped"
      },
      since: { major: 5, minor: 0 }
    },
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: true,
        sampling: true,
        thinkingOff: "left out"
      },
      since: { major: 5, minor: 5 }
    }
  ],
  sonnet: [
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: false,
        sampling: true,
        thinkingOff: null
      },
      since: { major: 4, minor: 7 }
    },
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: true,
        sampling: true,
        thinkingOff: "between_tools"
      },
      since: { major: 5, minor: 5 }
    },
    {
      rules: {
        budgetToAdaptive: true,
        forcedToolChoice: true,
        sampling: true,
        thinkingOff: "left out"
      },
      since: { major: 5, minor: 6 }
    }
  ]
};
var BEFORE_EVERY_ROW = {
  budgetToAdaptive: false,
  forcedToolChoice: false,
  sampling: false,
  thinkingOff: null
};
function claudeTargetRules(model) {
  const family = claudeFamily(model);
  const version = claudeVersion(model);
  if (family === null || version === null)
    return null;
  let found = BEFORE_EVERY_ROW;
  for (const row of CLAUDE_TARGET_RULES[family] ?? []) {
    if (versionAtLeast(version, row.since))
      found = row.rules;
  }
  return found;
}
var ABOVE_HIGH = new Set(["max", "xhigh"]);
function requestForClaudeFallback(body, model) {
  const rules = claudeTargetRules(model);
  if (rules === null)
    return { body, changes: [] };
  const out = { ...body };
  const changes = [];
  const capEffort = (why) => {
    const outputConfig = body.output_config;
    if (isJsonObject5(outputConfig) && typeof outputConfig.effort === "string" && ABOVE_HIGH.has(outputConfig.effort)) {
      out.output_config = { ...outputConfig, effort: "high" };
      changes.push(`effort ${outputConfig.effort} -> high${why}`);
    }
  };
  const thinking = body.thinking;
  const type = isJsonObject5(thinking) ? thinking.type : undefined;
  if (type === "disabled" || type === "between_tools") {
    if (rules.thinkingOff === "left out") {
      delete out.thinking;
      changes.push(`thinking ${type} -> left out (always on)`);
      const outputConfig = isJsonObject5(body.output_config) ? body.output_config : undefined;
      if (outputConfig?.effort === undefined) {
        out.output_config = { ...outputConfig, effort: "low" };
        changes.push("effort low (nearest to thinking off)");
      }
    } else if (rules.thinkingOff === "between_tools") {
      if (type === "disabled") {
        out.thinking = { type: "between_tools" };
        changes.push("thinking disabled -> between_tools");
      }
      capEffort("");
    } else {
      if (type === "between_tools") {
        out.thinking = { type: "disabled" };
        changes.push("thinking between_tools -> disabled");
      }
      if (rules.thinkingOff === "capped")
        capEffort(" (thinking off)");
    }
  } else if (isJsonObject5(thinking) && thinking.type === "enabled" && rules.budgetToAdaptive) {
    const { budget_tokens: _, ...kept } = thinking;
    out.thinking = { ...kept, type: "adaptive" };
    changes.push("thinking enabled (budget) -> adaptive");
  }
  const toolChoice = body.tool_choice;
  if (rules.forcedToolChoice && isJsonObject5(toolChoice) && (toolChoice.type === "any" || toolChoice.type === "tool")) {
    out.tool_choice = toolChoice.disable_parallel_tool_use === undefined ? { type: "auto" } : { disable_parallel_tool_use: toolChoice.disable_parallel_tool_use, type: "auto" };
    changes.push(`tool_choice ${toolChoice.type} -> auto`);
  }
  if (rules.sampling) {
    for (const field of ["temperature", "top_p", "top_k"]) {
      if (body[field] !== undefined) {
        delete out[field];
        changes.push(`${field} left out`);
      }
    }
  }
  return changes.length > 0 ? { body: out, changes } : { body, changes };
}
var encoder = new TextEncoder;
function isJsonObject5(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseBody(bytes) {
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  return isJsonObject5(parsed) ? parsed : null;
}
function deadline(ms) {
  let timer;
  const done = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), Math.max(0, ms));
  });
  return { clear: () => clearTimeout(timer), done };
}
function sameModel(a, b) {
  return withoutContextSuffix(a) === withoutContextSuffix(b);
}
function withoutEmptyBreakers(state) {
  if (state.breakers !== undefined && Object.keys(state.breakers).length === 0) {
    delete state.breakers;
  }
}
function withoutEmptyChecksDown(state) {
  if (state.checksDown !== undefined && Object.keys(state.checksDown).length === 0) {
    delete state.checksDown;
  }
}
function stateWriter(deps, what, save) {
  if (save === undefined)
    return () => {};
  let queued = false;
  let lastError = "";
  return () => {
    if (queued)
      return;
    queued = true;
    const task = new Promise((resolve) => {
      const settle = (failed) => {
        queued = false;
        if (failed === undefined)
          lastError = "";
        else {
          const message = messageOf(failed.error);
          if (message !== lastError)
            deps.log(`ERROR cannot write ${what}: ${message}`);
          lastError = message;
        }
        resolve();
      };
      setTimeout(() => retryByTimer(save, settle, deps.platform), 0);
    });
    deps.background?.(task);
  };
}
function answeredSide(target) {
  if (target === "none")
    return null;
  return target === "anthropic" || target.startsWith("claude-") ? "anthropic" : "fallback";
}
function createRouter(deps) {
  const startedAt = deps.now();
  const stats = { fallbacks: 0, requests: 0 };
  const allowedHosts = new Set([`127.0.0.1:${deps.port}`, `localhost:${deps.port}`]);
  const cooling = new Map;
  const aliasesLogged = new Set;
  const translationsLogged = new Set;
  const limitState = loadedState(deps.loadState, parseLimitState, emptyLimitState, {
    file: "the limit state file",
    name: "the limit state",
    after: "it starts over"
  });
  for (const slot of Object.keys(limitState.breakers ?? {})) {
    if (!currentBreakers(limitState, deps.now()).some(([key]) => key === slot)) {
      delete limitState.breakers?.[slot];
    }
  }
  withoutEmptyBreakers(limitState);
  for (const key of Object.keys(limitState.checksDown ?? {})) {
    if (!currentChecksDown(limitState, deps.now()).some(([current]) => current === key)) {
      delete limitState.checksDown?.[key];
    }
  }
  withoutEmptyChecksDown(limitState);
  const safetyChecks = loadedState(deps.loadSafetyChecks, parseSafetyCheckState, emptySafetyChecks, {
    file: "the safety-check file",
    name: "the safety-check counts",
    after: "counting starts over"
  });
  const fellBack = new Set;
  const untestedLogged = new Set;
  const unknownProfiles = new Set;
  const cleanedLogged = new Set;
  const markedLogged = new Set;
  const restoredLogged = new Set;
  const threadRefusedLogged = new Set;
  const threadMadeBy = threadModels();
  const slotlessPathsLogged = new Set;
  let checkedConfig = null;
  const openBreakers = new Map;
  const probing = new Set;
  const restReasons = new Map;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const persist = stateWriter(deps, "the limit state", deps.saveState === undefined ? undefined : () => deps.saveState?.(formatLimitState(limitState)));
  const persistChecks = stateWriter(deps, "the safety-check counts", deps.saveSafetyChecks === undefined ? undefined : () => deps.saveSafetyChecks?.(formatSafetyCheckState(safetyChecks)));
  const loadState = deps.loadState;
  const saveState = deps.saveState;
  const persistSeen = stateWriter(deps, "the seen Claude ids", loadState === undefined || saveState === undefined ? undefined : () => {
    const text = loadState();
    const there = text === null ? null : parseLimitState(text);
    const base = there ?? limitState;
    saveState(formatLimitState({
      ...base,
      seenClaude: mergeSeenClaude(there?.seenClaude ?? {}, limitState.seenClaude ?? {})
    }));
  });
  const recent = [];
  function noteSeenClaude(model) {
    const id = withoutContextSuffix(model);
    if (!isClaudeModelId(id))
      return;
    const seen = limitState.seenClaude ?? {};
    const isNew = !Object.hasOwn(seen, id);
    limitState.seenClaude = mergeSeenClaude(seen, { [id]: deps.now() });
    if (isNew)
      persistSeen();
  }
  function loadedState(load, parse, empty, words) {
    if (load === undefined)
      return empty();
    let text;
    try {
      text = load();
    } catch (error) {
      deps.log(`WARN cannot read ${words.name}: ${messageOf(error)}`);
      return empty();
    }
    if (text === null)
      return empty();
    const parsed = parse(text);
    if (parsed === null) {
      deps.log(`WARN ${words.file} is not one this version reads; ${words.after}`);
      return empty();
    }
    return parsed;
  }
  function observeClaude(model, response, path) {
    if (!isModelCall(path))
      return null;
    const id = withoutContextSuffix(model);
    const limit = planUsageLimit(response.status, (name) => response.headers.get(name));
    if (limit !== null) {
      const before = limitState.limits[id];
      limitState.limits[id] = { ...limit, seenAt: deps.now() };
      if (before === undefined || before.resetsAt !== limit.resetsAt || deps.now() - before.seenAt >= FALLBACK_SAVE_EVERY_MS) {
        persist();
      } else {
        limitState.limits[id] = before;
      }
      return limit;
    }
    if (response.status >= 400)
      return null;
    const ended = recordsEndedBy(id, response.headers, limitState.limits);
    for (const model of ended)
      delete limitState.limits[model];
    for (const [key, record] of Object.entries(limitState.fallbacks)) {
      if (!ended.includes(record.model))
        continue;
      delete limitState.fallbacks[key];
      deps.log(`${key}: ${record.model} answers again; its fallback is over`);
    }
    if (ended.length > 0)
      persist();
    return null;
  }
  function knownLimit(target, nowMs) {
    if (target.kind !== "anthropic")
      return null;
    const id = withoutContextSuffix(target.model);
    const limit = Object.hasOwn(limitState.limits, id) ? limitState.limits[id] : undefined;
    if (limit === undefined || limit.resetsAt === null || limit.resetsAt * 1000 <= nowMs)
      return null;
    if (dateHeldReset(limit.resetsAt) === null)
      return null;
    return { claim: limit.claim, resetsAt: limit.resetsAt };
  }
  function noteFallback(slot, model, limit, outcome, profile) {
    const now = deps.now();
    const key = stateKeyFor(slot, profile);
    const before = limitState.fallbacks[key];
    const resetsAt = dateHeldReset(limit?.resetsAt ?? before?.resetsAt ?? null);
    const reset = resetsAt === null ? "no reset time given" : `resets ${new Date(resetsAt * 1000).toISOString()}`;
    const claim = printable(limit?.claim ?? "plan limit", 40);
    if (!outcome.response.ok) {
      if (before === undefined) {
        deps.log(`WARN ${key}: ${model} is at its plan usage limit (${claim}, ${reset}); its fallback ${outcome.target} answered ${outcome.response.status}`);
      }
      return;
    }
    fellBack.add(model);
    if (before === undefined) {
      deps.log(`WARN ${key}: ${model} is at its plan usage limit (${claim}, ${reset}); answering from ${outcome.target} until ${model} answers again`);
    }
    limitState.fallbacks[key] = {
      lastAt: now,
      model,
      resetsAt,
      since: before?.since ?? now,
      target: outcome.target
    };
    if (before === undefined || before.target !== outcome.target || before.resetsAt !== resetsAt || now - before.lastAt >= FALLBACK_SAVE_EVERY_MS) {
      persist();
    }
  }
  function configFor(profile) {
    const machine = deps.getConfig();
    if (profile === null)
      return machine;
    const view = profileView(machine, profile);
    if (view !== null)
      return view;
    if (!unknownProfiles.has(profile)) {
      unknownProfiles.add(profile);
      const names = profileNames(machine);
      deps.log(`WARN profile "${printable(profile, 64)}" is not in ${deps.configPath} (profiles: ${names.length > 0 ? names.join(", ") : "none"}); its requests answer as plain Claude`);
    }
    return plainClaudeView(machine);
  }
  function dropRemovedFallbacks(config) {
    if (config === checkedConfig)
      return;
    checkedConfig = config;
    const scopes = new Map([[null, config], ...profileViews(config)]);
    let changed = false;
    for (const key of Object.keys(limitState.fallbacks)) {
      const { profile, slot } = scopeOfStateKey(key);
      const view = scopes.get(profile);
      if (view !== undefined && Object.hasOwn(view.slots, slot) && fallbackOn(view, slot))
        continue;
      delete limitState.fallbacks[key];
      deps.log(`${key}: removed from the config; its fallback record is dropped`);
      changed = true;
    }
    for (const [key, record] of Object.entries(limitState.checksDown ?? {})) {
      const view = scopes.get(scopeOfStateKey(key).profile);
      const stale = view === undefined || record.why !== "failed" && record.why !== "chain-failed" && judgeStandInState(view) !== record.why;
      if (!stale)
        continue;
      delete limitState.checksDown?.[key];
      changed = true;
    }
    withoutEmptyChecksDown(limitState);
    if (changed)
      persist();
    for (const key of new Set([
      ...openBreakers.keys(),
      ...Object.keys(limitState.breakers ?? {})
    ])) {
      const { profile, slot } = scopeOfStateKey(key);
      const view = scopes.get(profile);
      if (view !== undefined && Object.hasOwn(view.slots, slot) && breakerOn(view, slot))
        continue;
      closeBreaker(slot, profile, "removed from the config or switched off");
    }
  }
  function judgeTargetsOf(config) {
    const judge = resolveRoute(JUDGE_SLOT, config);
    if (judge.kind !== "slot")
      return [];
    return targetsInUse(judge.targets, fallbackOn(config, JUDGE_SLOT)).filter((target) => {
      const text = formatTarget(target);
      if (judgeTargetUsable(config, text))
        return true;
      if (!untestedLogged.has(text)) {
        untestedLogged.add(text);
        deps.log(`WARN ${JUDGE_SLOT}: ${text} has not passed the judge test, so it judges nothing. Test and set it: ${COMMAND} gateway slot judge <targets>`);
      }
      return false;
    });
  }
  function hadFallback(model) {
    return fellBack.has(model);
  }
  function signatureWarn(model, status) {
    const id = withoutContextSuffix(model);
    if (status !== 400 || !hadFallback(id))
      return;
    return (snippet) => {
      if (!snippet.includes(BAD_SIGNATURE))
        return;
      deps.log(`WARN ${id} refused a thinking block's signature: this conversation holds a thinking block another model wrote for ${id}. Claude Code 2.1.300 sent the request once more and was answered (seen live); if the session stays stuck, /rewind in Claude Code to the message before the other model answered, or start a new session`);
    };
  }
  async function discard(response) {
    try {
      await response.body?.cancel();
    } catch (error) {
      deps.log(`WARN could not cancel a discarded upstream body: ${messageOf(error)}`);
    }
  }
  async function errorSnippet(response, known) {
    const encoding = response.headers.get("content-encoding");
    const compressed = encoding !== null && encoding.trim().toLowerCase() !== "identity";
    const format = compressed ? decompressionFormat(encoding) : null;
    if (compressed && format === null) {
      discard(response);
      return `(${printable(encoding, 40)} body)`;
    }
    const raw = response.body;
    if (raw === null)
      return "(no body)";
    const body = format === null ? raw : raw.pipeThrough(new DecompressionStream(format));
    const reader = body.getReader();
    const timer = deadline(1000);
    let readFailed = false;
    try {
      const step = await Promise.race([reader.read(), timer.done]);
      if (step === "timeout")
        return "(no body within 1 s)";
      if (step.done)
        return "(empty body)";
      return snippetText(step.value, known);
    } catch (error) {
      readFailed = true;
      return `(${format === null ? "" : `${printable(encoding ?? "", 40)} `}body unreadable: ${messageOf(error)})`;
    } finally {
      timer.clear();
      reader.cancel().catch((error) => {
        if (!readFailed) {
          deps.log(`WARN could not cancel an upstream error body: ${messageOf(error)}`);
        }
      });
    }
  }
  function logErrorAnswer(response, known, prefix, follow) {
    const task = errorSnippet(response, known).then((snippet) => {
      deps.log(`${prefix} \u2014 ${snippet}`);
      follow?.(snippet);
    }, (error) => {
      deps.log(`${prefix} \u2014 (body unreadable: ${messageOf(error)})`);
    });
    deps.background?.(task);
  }
  function knownSecrets(req, config) {
    const known = Object.values(config.backends).map((backend) => backend.apiKey);
    for (const name of ["x-api-key", "authorization"]) {
      const value = req.headers.get(name);
      if (value === null)
        continue;
      known.push(value);
      const space = value.indexOf(" ");
      if (space !== -1)
        known.push(value.slice(space + 1).trim());
    }
    return known;
  }
  async function send(req, upstream, deadlineAt) {
    if (req.signal.aborted)
      return { failure: "client closed the request", status: null };
    const controller = new AbortController;
    req.signal.addEventListener("abort", () => controller.abort(req.signal.reason), { once: true });
    const timer = deadlineAt === null ? null : deadline(deadlineAt - deps.now());
    const init = {
      body: upstream.body,
      decompress: false,
      headers: upstream.headers,
      method: upstream.method,
      signal: controller.signal
    };
    const pending = backendFetch(upstream.url, init, deps.fetch);
    try {
      const first = await (timer === null ? pending : Promise.race([pending, timer.done]));
      if (first !== "timeout")
        return { response: first };
      controller.abort(new Error(NO_HEADERS_IN_TIME));
      pending.then(discard, () => {
        return;
      });
      return { failure: NO_HEADERS_IN_TIME, status: null };
    } catch (error) {
      return { failure: messageOf(error), status: null };
    } finally {
      timer?.clear();
    }
  }
  async function holdFirstEvent(response, deadlineAt, options) {
    const body = response.body;
    if (body === null)
      return { failure: "an event stream with no body", status: response.status };
    const reader = body.getReader();
    const decoder = new TextDecoder;
    const scanner = sseScanner();
    const held = [];
    const fail = (failure, status) => {
      reader.cancel().catch((error) => {
        deps.log(`WARN could not cancel a held upstream stream: ${messageOf(error)}`);
      });
      return { failure, status };
    };
    for (;; ) {
      const timer = deadlineAt === null ? null : deadline(deadlineAt - deps.now());
      let step;
      try {
        step = await (timer === null ? reader.read() : Promise.race([reader.read(), timer.done]));
      } catch (error) {
        return {
          failure: `the stream broke before its first event: ${messageOf(error)}`,
          status: null
        };
      } finally {
        timer?.clear();
      }
      if (step === "timeout")
        return fail(NO_EVENT_IN_TIME, null);
      if (step.done) {
        if (options.last)
          break;
        return { failure: "the stream ended before its first event", status: response.status };
      }
      held.push(step.value);
      const verdict = scanner.push(decoder.decode(step.value, { stream: true }));
      if (verdict === "error" && !options.last) {
        const reason = maskedLine(scanner.decidedData(), options.known, SNIPPET_MAX, {
          ascii: true
        });
        return fail(`an error event before the first real one${reason === "" ? "" : `: ${reason}`}`, response.status);
      }
      if (verdict !== null)
        break;
    }
    const replay = new ReadableStream({
      cancel: (reason) => reader.cancel(reason),
      async pull(controller) {
        const next = held.shift();
        if (next !== undefined) {
          controller.enqueue(next);
          return;
        }
        const { done, value } = await reader.read();
        if (done)
          controller.close();
        else
          controller.enqueue(value);
      }
    });
    return {
      response: new Response(replay, {
        headers: response.headers,
        status: response.status,
        statusText: response.statusText
      })
    };
  }
  async function readJsonAnswer(response, known) {
    const encoding = (response.headers.get("content-encoding") ?? "").trim().toLowerCase();
    if (encoding !== "" && encoding !== "identity")
      return { response };
    let bytes;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      return { failure: `the answer broke off: ${messageOf(error)}`, status: null };
    }
    const parsed = parseBody(bytes);
    if (parsed !== null && parsed.type === "error") {
      const reason = snippetText(bytes, known);
      return {
        failure: `an error in its ${response.status} answer: ${reason}`,
        status: response.status
      };
    }
    return {
      response: new Response(bytes, {
        headers: response.headers,
        status: response.status,
        statusText: response.statusText
      })
    };
  }
  function restsAfterStall(target) {
    return target?.kind === "backend";
  }
  function endIfSilent(response, label, idleMs, rests) {
    const body = response.body;
    if (body === null)
      return response;
    const reader = body.getReader();
    const guarded = new ReadableStream({
      cancel: (reason) => reader.cancel(reason),
      async pull(controller) {
        const timer = deadline(idleMs);
        const read = reader.read();
        try {
          const step = await Promise.race([read, timer.done]);
          if (step === "timeout") {
            read.catch(() => {
              return;
            });
            reader.cancel().catch((error) => {
              deps.log(`WARN could not cancel a stalled upstream stream: ${messageOf(error)}`);
            });
            deps.log(`WARN ${label} sent no byte for ${idleMs} ms (timeouts.streamIdleMs); its stream was ended${rests ? " and the target rests" : ""}`);
            if (rests)
              noteCooldown(label, { failure: `no byte for ${idleMs} ms`, status: null });
            controller.error(new Error(`${label} sent no byte for ${idleMs} ms`));
            return;
          }
          if (step.done) {
            controller.close();
            return;
          }
          controller.enqueue(step.value);
        } catch (error) {
          controller.error(error);
        } finally {
          timer.clear();
        }
      }
    });
    return new Response(guarded, {
      headers: response.headers,
      status: response.status,
      statusText: response.statusText
    });
  }
  function relayAnswer(upstream, target, label, config, url) {
    const bounded = isModelCall(url.pathname) && upstream.ok && (upstream.headers.get("content-type") ?? "").includes("text/event-stream") ? endIfSilent(upstream, label, streamIdleMs(config), restsAfterStall(target)) : upstream;
    return relay(bounded, target);
  }
  function relay(upstream, target) {
    const headers = responseHeaders(upstream.headers, target?.kind === "backend" ? deps.now() : null);
    return new Response(NULL_BODY_STATUS.has(upstream.status) ? null : upstream.body, {
      headers,
      status: upstream.status,
      statusText: upstream.statusText
    });
  }
  function threadKey(req, requested) {
    return JSON.stringify([
      sessionIdOf(req.headers),
      sessionIdOf(req.headers, "x-claude-code-agent-id"),
      withoutContextSuffix(requested)
    ]);
  }
  function threadMaker(req, requested, first) {
    return threadMadeBy.madeOn(threadKey(req, requested)) ?? (requested.startsWith("claude-") ? requested : formatTarget(first));
  }
  function threadTurnRefusal(req, url, body, target, requested, first, name) {
    if (!isThreadTurn(url.pathname, body))
      return null;
    let why = "keeps no message thread";
    if (target.kind === "anthropic") {
      const madeBy = threadMaker(req, requested, first);
      if (sameModel(target.model, madeBy))
        return null;
      why = `did not make this message thread (${printable(madeBy)} did)`;
    }
    const label = formatTarget(target);
    if (!threadRefusedLogged.has(label)) {
      threadRefusedLogged.add(label);
      deps.log(`WARN ${printable(name)}: ${printable(label)} ${why}; a thread continue is answered 400 ${THREAD_UNSUPPORTED_CODE} and Claude Code resends the turn whole (logged once per target)`);
    }
    return threadUnsupportedRefusal();
  }
  function noteThreadMade(req, url, body, requested, madeBy, response) {
    if (!response.ok || !isModelCall(url.pathname) || !isThreadCreate(body))
      return;
    threadMadeBy.record(threadKey(req, requested), madeBy);
  }
  function anthropicUpstream(req, url, config, body) {
    return {
      body: forClaude(url, body),
      headers: anthropicRequestHeaders(req.headers),
      method: req.method,
      url: `${deps.anthropicBaseUrl ?? config.anthropicBaseUrl}${url.pathname}${url.search}`
    };
  }
  function forClaude(url, body) {
    if (body === null || messagePathKind(url.pathname) === "other")
      return body;
    if (!holdsRouterMark(body))
      return body;
    const parsed = parseBody(body);
    if (parsed === null)
      return body;
    const out = withoutRouterThinking(parsed);
    if (out.removed === 0)
      return body;
    const model = typeof parsed.model === "string" ? parsed.model : "-";
    if (!markedLogged.has(model)) {
      markedLogged.add(model);
      deps.log(`removed ${out.removed} of the router's own thinking blocks for ${printable(model)} (a Claude model refuses a signature it did not issue; logged once per model)`);
    }
    return encoder.encode(JSON.stringify(out.body));
  }
  function fitForClaude(body, model, guard) {
    if (guard)
      return body;
    const fitted = requestForClaudeFallback(body, model);
    const text = `${model}: ${fitted.changes.join(", ")}`;
    if (fitted.changes.length > 0 && !translationsLogged.has(text)) {
      translationsLogged.add(text);
      deps.log(`translated for ${printable(text, 200)} (requestForClaudeFallback; logged once per kind)`);
    }
    return fitted.body;
  }
  function ownThinkingFor(body, target) {
    const out = thinkingForBackend(body);
    const label = formatTarget(target);
    if (out.restored + out.bare > 0 && !restoredLogged.has(label)) {
      restoredLogged.add(label);
      deps.log(`${printable(label)} got its own signature back on ${out.restored} of the router's thinking blocks, ${out.bare} sent with none (thinkingForBackend; logged once per target)`);
    }
    return out.body;
  }
  function targetUpstream(req, url, config, body, target, guard, asked, pin) {
    if (target.kind === "anthropic" && asked !== null && sameModel(target.model, asked.model)) {
      return { upstream: anthropicUpstream(req, url, config, asked.sent) };
    }
    if (target.kind === "anthropic") {
      const bytes = encoder.encode(JSON.stringify({
        ...fitForClaude(body, target.model, guard),
        model: withoutContextSuffix(target.model)
      }));
      return { upstream: anthropicUpstream(req, url, config, bytes) };
    }
    const backend = Object.hasOwn(config.backends, target.backend) ? config.backends[target.backend] : undefined;
    if (backend === undefined)
      return { error: `backend "${target.backend}" is not in the config` };
    const affordableBody = {
      ...effortPinForBackend(reasoningOffForBackend(toolSearchForBackend(ownThinkingFor(body, target)), {
        absentIsOff: guard
      }), pin),
      model: target.model
    };
    delete affordableBody.metadata;
    return {
      upstream: {
        body: encoder.encode(JSON.stringify(affordableBody)),
        headers: backendRequestHeaders(req.headers, backend.apiKey),
        method: "POST",
        url: `${backend.baseUrl}${url.pathname}`
      }
    };
  }
  function noteCooldown(label, result) {
    if ("response" in result && result.response.ok) {
      cooling.delete(label);
      return;
    }
    const status = "response" in result ? result.response.status : result.status;
    if (status !== null && status >= 200 && status <= 299)
      return;
    const retryAfter = "response" in result ? retryAfterSeconds(result.response.headers.get("retry-after"), deps.now()) : null;
    const seconds = cooldownSeconds(status, retryAfter);
    if (seconds === null)
      return;
    cooling.set(label, deps.now() + seconds * 1000);
    restReasons.set(label, {
      reason: printable("response" in result ? `HTTP ${status}` : result.failure, 120),
      status
    });
  }
  function coolingNow() {
    const now = deps.now();
    const out = {};
    for (const [label, until] of cooling) {
      if (until <= now)
        cooling.delete(label);
      else
        out[label] = Math.ceil((until - now) / 1000);
    }
    return out;
  }
  function closed(result, label) {
    if ("response" in result)
      discard(result.response);
    return {
      fallbacks: 0,
      response: anthropicError(499, "api_error", "client closed the request"),
      skipped: 0,
      target: label
    };
  }
  async function chain(req, url, config, body, targets, name, guard, asked = null, hold = null) {
    const sentPins = new Map;
    const outcome = await chainAttempt(req, url, config, body, targets, name, guard, asked, hold, sentPins);
    const pin = sentPins.get(outcome.target);
    return pin === undefined ? outcome : { ...outcome, effort: pin, effortPinned: true };
  }
  async function chainAttempt(req, url, config, body, targets, name, guard, asked, hold, sentPins) {
    const standsInFor = guard ? null : asked?.model ?? null;
    const requested = asked?.model ?? String(body.model);
    const failures = [];
    const records = [];
    const note = (label, status, reason, capacity, until = cooling.get(label) ?? deps.now()) => {
      records.push({ capacity, reason: printable(reason, 120), status, target: label, until });
    };
    const tail = [];
    const capacityOf = () => {
      const all = [...records, ...tail];
      return hold !== null && all.length > 0 && all.every((record) => record.capacity) ? all.map((record) => ({
        reason: record.reason,
        status: record.status,
        target: record.target,
        until: record.until
      })) : undefined;
    };
    let fallbacks = 0;
    let skipped = 0;
    let lastTimedOut = false;
    const passMs = deps.now();
    const atLimit = targets.map((target, index) => {
      const limit = index === 0 ? null : knownLimit(target, passMs);
      const until = cooling.get(formatTarget(target));
      return limit === null || until === undefined || until <= passMs ? null : { limit, until };
    });
    let lastIndex = targets.length - 1;
    while (lastIndex > 0 && atLimit[lastIndex] !== null)
      lastIndex -= 1;
    const skipAtLimit = (index) => {
      const target = targets[index];
      const skip = atLimit[index];
      if (target === undefined || skip === null || skip === undefined)
        return;
      const label = formatTarget(target);
      const claim = printable(skip.limit.claim ?? "plan limit", 40);
      failures.push(`${label}: at its plan usage limit`);
      tail.push({
        capacity: true,
        reason: `at its plan usage limit (${claim})`,
        status: 429,
        target: label,
        until: skip.until
      });
      skipped += 1;
      if (hold?.holding === true)
        return;
      deps.log(`WARN ${name}: ${label} skipped: at its plan usage limit (${claim}, resets ${new Date(skip.limit.resetsAt * 1000).toISOString()}); asked again from ${new Date(skip.until).toISOString()}`);
    };
    for (const [index, target] of targets.entries()) {
      if (index > lastIndex) {
        skipAtLimit(index);
        continue;
      }
      const last = index === lastIndex;
      const label = formatTarget(target);
      const askedAtLimit = targets.slice(0, index).some((before) => before.kind === "backend") && knownLimit(target, deps.now()) !== null;
      const restsUntil = cooling.get(label);
      const resting = restsUntil !== undefined && restsUntil > deps.now();
      if (resting && (!last || hold?.holding === true && target.kind === "backend")) {
        failures.push(`${label}: resting after a failure`);
        const why = restReasons.get(label);
        note(label, why?.status ?? null, why?.reason ?? "resting after a failure", true, restsUntil);
        skipped += 1;
        continue;
      }
      if (hold?.holding === true && probing.has(label)) {
        failures.push(`${label}: another request is asking it`);
        note(label, null, "another request is probing it", true);
        skipped += 1;
        continue;
      }
      const firstByteWait = target.kind === "backend" && (guard || !last && body.stream === true) ? config.timeouts.firstByteMs : null;
      const lastWaitMs = hold !== null && last && target.kind === "backend" && body.stream === true ? hold.lastWaitMs : null;
      const budgetMs = last && target.kind === "backend" && body.stream === true && hold !== null ? BREAKER_HEARTBEAT_WAIT_MS : firstByteWait ?? config.timeouts.firstByteMs;
      const probeWaitMs = hold?.holding === true && target.kind === "backend" ? Math.min(budgetMs, hold.leftMs) : null;
      const waitMs = probeWaitMs ?? lastWaitMs ?? firstByteWait;
      const deadlineAt = waitMs === null ? null : deps.now() + waitMs;
      const holdCutShort = hold?.holding === true && target.kind === "backend" && hold.leftMs < budgetMs;
      const threadRefusal = threadTurnRefusal(req, url, body, target, requested, targets[0] ?? target, name);
      if (threadRefusal !== null) {
        return { fallbacks, response: threadRefusal, skipped, target: label };
      }
      const pin = effortPin(config, name, label);
      const built = targetUpstream(req, url, config, body, target, guard, asked, pin);
      if (!("error" in built) && target.kind === "backend" && pin !== undefined)
        sentPins.set(label, pin);
      const probe = hold?.holding === true && !("error" in built);
      if (probe) {
        probing.add(label);
        if (hold !== null)
          hold.probes.count += 1;
      }
      let result;
      try {
        result = "error" in built ? { failure: built.error, status: null } : await send(req, built.upstream, deadlineAt);
        if (req.signal.aborted)
          return closed(result, label);
        if (target.kind === "anthropic" && "response" in result) {
          observeClaude(target.model, result.response, url.pathname);
        }
        if ("response" in result && (!last || guard || lastWaitMs !== null) && target.kind === "backend" && result.response.ok && (result.response.headers.get("content-type") ?? "").includes("text/event-stream")) {
          result = await holdFirstEvent(result.response, deadlineAt, {
            known: knownSecrets(req, config),
            last
          });
          if (req.signal.aborted)
            return closed(result, label);
        } else if ("response" in result && !last && target.kind === "backend" && result.response.ok && (result.response.headers.get("content-type") ?? "").includes("application/json")) {
          result = await readJsonAnswer(result.response, knownSecrets(req, config));
          if (req.signal.aborted)
            return closed(result, label);
        }
      } finally {
        if (probe)
          probing.delete(label);
      }
      const timeoutCutShort = holdCutShort && "failure" in result && (result.failure === NO_HEADERS_IN_TIME || result.failure === NO_EVENT_IN_TIME);
      if (isModelCall(url.pathname) && !timeoutCutShort)
        noteCooldown(label, result);
      if ("failure" in result) {
        lastTimedOut = last && (result.failure === NO_HEADERS_IN_TIME || result.failure === NO_EVENT_IN_TIME);
        failures.push(`${label}: ${result.failure}`);
        note(label, result.status, result.failure, !("error" in built) && isCapacityFailure(result.status));
        if (!last) {
          fallbacks += 1;
          deps.log(`WARN ${label} failed (${result.failure}); trying the next target`);
        }
        continue;
      }
      noteThreadMade(req, url, body, requested, label, result.response);
      const status = result.response.status;
      const decision = fallbackKind(status, target);
      if (decision === "stay" || last) {
        if (decision !== "stay") {
          for (let next = index + 1;next < targets.length; next += 1)
            skipAtLimit(next);
        }
        if (target.kind === "backend" && status >= 300 && status <= 399) {
          logErrorAnswer(result.response, knownSecrets(req, config), `WARN ${label} answered a redirect (${status}); refused`);
          return {
            fallbacks,
            response: anthropicError(502, "api_error", `cc-smart-dev-kit-router: ${label} answered a redirect (${status}); not passed on`),
            skipped,
            target: label
          };
        }
        if (target.kind === "backend" && (status === 401 || status === 403)) {
          const refused = backendKeyRefused(label, target.backend, status, !guard);
          logErrorAnswer(result.response, knownSecrets(req, config), `WARN ${label} answered ${status}; returned as a ${refused.status} (the backend refused its key)`);
          return {
            fallbacks,
            response: refused,
            skipped,
            target: label
          };
        }
        if (status >= 400) {
          const known = knownSecrets(req, config);
          const follow = target.kind === "anthropic" ? signatureWarn(target.model, status) : standsInFor === null || status !== 400 && status !== 413 ? undefined : (snippet) => {
            const kind = TOO_LONG.test(snippet) ? "too long" : UNSUPPORTED.test(snippet) ? "a kind of content it does not take" : null;
            if (kind === null)
              return;
            deps.log(`WARN ${name}: ${label} refused this ${standsInFor} conversation (${kind}). A long ([1m], 200k+ tokens) or rich (images, documents, server tools) ${standsInFor} conversation may be more than ${label} takes: /compact it, start a new one, or put a target that takes it first in ${name}`);
          };
          if (target.kind === "backend" && !guard && isModelCall(url.pathname) && isRefusalStatus(status)) {
            const snippet = await errorSnippet(result.response, known);
            const refused = backendRefusal(label, status, snippet);
            deps.log(`WARN ${label} answered ${status}; returned as a ${refused.status} (Claude Code would send a ${status} again without its deferred tools) \u2014 ${snippet}`);
            follow?.(snippet);
            return { fallbacks, response: refused, skipped, target: label };
          }
          logErrorAnswer(result.response.clone(), known, `WARN ${label} answered ${status}; returned as it is`, follow);
        }
        const answer = {
          fallbacks,
          response: relayAnswer(result.response, target, label, config, url),
          skipped,
          target: label
        };
        if (last && hold !== null && (target.kind === "backend" || askedAtLimit) && isCapacityFailure(status)) {
          note(label, status, `HTTP ${status}`, true);
          const capacity = capacityOf();
          if (capacity !== undefined)
            answer.capacity = capacity;
        }
        return answer;
      }
      logErrorAnswer(result.response, knownSecrets(req, config), `WARN ${label} answered ${status}; trying the next target`);
      failures.push(`${label}: HTTP ${status}`);
      note(label, status, `HTTP ${status}`, isCapacityFailure(status));
      fallbacks += 1;
    }
    const lastTarget = targets[lastIndex];
    const answered = failures.join("; ") || "no targets";
    const capacity = capacityOf();
    return {
      ...capacity === undefined ? {} : { capacity },
      fallbacks,
      response: lastTimedOut ? anthropicError(504, "timeout_error", `cc-smart-dev-kit-router: no target for ${name} answered within ${config.timeouts.firstByteMs} ms (${answered})`) : anthropicError(502, "api_error", `cc-smart-dev-kit-router: no target for ${name} answered (${answered})`),
      skipped,
      target: lastTarget === undefined ? "none" : formatTarget(lastTarget)
    };
  }
  function refusal(message) {
    return {
      fallbacks: 0,
      response: anthropicError(403, "permission_error", message),
      skipped: 0,
      target: "refused"
    };
  }
  function holdLimitMs(config, body) {
    const limit = breakerHoldMs(config);
    return body.stream === true ? limit : Math.min(limit, BREAKER_HOLD_NON_STREAMING_MS);
  }
  function holdMode(config, body, startMs, holding, probes) {
    const limit = holdLimitMs(config, body);
    const left = limit === 0 ? Number.POSITIVE_INFINITY : Math.max(startMs + limit - deps.now(), 0);
    return {
      holding,
      lastWaitMs: limit === 0 ? null : Math.min(BREAKER_HEARTBEAT_WAIT_MS, Math.max(left, 1)),
      leftMs: left,
      probes
    };
  }
  function recordBreaker(slot, open) {
    const now = deps.now();
    open.savedAt = now;
    limitState.breakers = {
      ...limitState.breakers,
      [slot]: {
        held: open.held,
        lastAt: now,
        since: open.since,
        targets: open.failures.map((failure) => ({
          status: failure.status,
          target: failure.target,
          until: failure.until
        }))
      }
    };
    persist();
  }
  function breakerFor(slot, profile, failures, holdMs) {
    const now = deps.now();
    const key = stateKeyFor(slot, profile);
    const existing = openBreakers.get(key);
    if (existing !== undefined) {
      existing.failures = failures;
      if (now - existing.savedAt >= FALLBACK_SAVE_EVERY_MS)
        recordBreaker(key, existing);
      return existing;
    }
    const before = currentBreakers(limitState, now).find(([stored]) => stored === key)?.[1];
    const open = {
      failures,
      held: before?.held ?? 0,
      heldNow: 0,
      reminderAt: now,
      savedAt: now,
      since: before?.since ?? now
    };
    openBreakers.set(key, open);
    recordBreaker(key, open);
    const wait = clientRetryAfter(earliestRestSeconds(failures, now));
    deps.log(`WARN ${key}: every target limited or down (${describeFailures(failures, now)}); holding requests up to ${Math.round(holdMs / 1000)} s, then asking Claude Code to retry (retry-after ${wait})`);
    return open;
  }
  function closeBreaker(slot, profile, why) {
    const key = stateKeyFor(slot, profile);
    const open = openBreakers.get(key);
    const stored = limitState.breakers !== undefined && Object.hasOwn(limitState.breakers, key) ? limitState.breakers[key] : undefined;
    if (open === undefined && stored === undefined)
      return;
    const since = open?.since ?? stored?.since ?? deps.now();
    const held = open?.held ?? stored?.held ?? 0;
    openBreakers.delete(key);
    delete limitState.breakers?.[key];
    withoutEmptyBreakers(limitState);
    persist();
    deps.log(`${key}: ${why} after ${formatDuration(deps.now() - since)}; ${held} requests held`);
  }
  function breakersNow() {
    return Object.fromEntries([...openBreakers].map(([slot, open]) => [
      slot,
      {
        held: open.held,
        heldNow: open.heldNow,
        since: open.since,
        targets: open.failures.map((failure) => ({
          status: failure.status,
          target: failure.target,
          until: failure.until
        }))
      }
    ]));
  }
  function pause(ms, ...signals) {
    return new Promise((resolve) => {
      const live = signals.filter((signal) => signal !== undefined);
      const finish = () => {
        for (const signal of live)
          signal.removeEventListener("abort", finish);
        resolve();
      };
      if (live.some((signal) => signal.aborted))
        return finish();
      for (const signal of live)
        signal.addEventListener("abort", finish, { once: true });
      sleep(ms).then(finish);
    });
  }
  async function holdRequest(ctx, config0, targets0, first) {
    const { asked, body, profile, probes, req, slot, startMs, url } = ctx;
    const key = stateKeyFor(slot, profile);
    let config = config0;
    let targets = targets0;
    let outcome = first;
    let open = breakerFor(slot, profile, first.capacity ?? [], holdLimitMs(config, body));
    const inherited = () => profile !== null && !profileNamesSlot(deps.getConfig(), profile, slot);
    let counted = null;
    const stopping = () => deps.shutdown?.aborted === true;
    const answer = (response) => ({
      outcome: {
        breaker: { held: counted !== null, probes: probes.count },
        fallbacks: 0,
        response,
        skipped: 0,
        target: `breaker(${key})`
      },
      targets
    });
    const remind = (nowMs) => {
      if (nowMs - open.reminderAt < BREAKER_REMINDER_MS)
        return;
      open.reminderAt = nowMs;
      deps.log(`WARN ${key}: still limited or down since ${formatClock(Math.floor(open.since / 1000), nowMs)}; ${open.held} requests held so far. Change it: ${breakerChangeHint(slot, profile, inherited())}`);
    };
    try {
      for (;; ) {
        discard(outcome.response);
        const now = deps.now();
        const failures = outcome.capacity ?? [];
        const endsAt = startMs + holdLimitMs(config, body);
        const reply = (nowMs, retryAfterSec, message) => breakerAnswer({
          failures,
          inherited: inherited(),
          nowMs,
          profile,
          sinceMs: open.since,
          slot,
          ...retryAfterSec === undefined ? {} : { retryAfterSec },
          ...message === undefined ? {} : { message }
        });
        if (stopping()) {
          return answer(reply(now, BREAKER_SHUTDOWN_RETRY_AFTER_SEC, `cc-smart-dev-kit-router: the router is restarting; ${slot} had no target answering. Ask again`));
        }
        if (now >= endsAt) {
          remind(now);
          return answer(reply(now));
        }
        if (counted === null) {
          if (open.heldNow >= BREAKER_MAX_HELD)
            return answer(reply(now));
          counted = open;
          open.heldNow += 1;
          open.held += 1;
        }
        await pause(Math.min(BREAKER_POLL_MS, endsAt - now), req.signal, deps.shutdown);
        if (req.signal.aborted) {
          return answer(anthropicError(499, "api_error", "client closed the request"));
        }
        if (stopping())
          continue;
        const next = configFor(profile);
        const route = resolveRoute(slot, next);
        if (route.kind !== "slot" || route.targets.length === 0) {
          return answer(reply(now, BREAKER_RELEASED_RETRY_AFTER_SEC, `cc-smart-dev-kit-router: ${slot} has no chain any more; ask again`));
        }
        config = next;
        targets = targetsInUse(route.targets, fallbackOn(next, slot));
        const holds = breakerOn(next, slot);
        const probingAt = deps.now();
        if (holds && startMs + holdLimitMs(next, body) - probingAt < next.timeouts.firstByteMs) {
          remind(probingAt);
          return answer(reply(probingAt));
        }
        outcome = await chain(req, url, config, body, targets, slot, false, asked, holds ? holdMode(config, body, startMs, openBreakers.has(key), probes) : null);
        if (req.signal.aborted)
          return { outcome, targets };
        if (outcome.capacity === undefined)
          return { outcome, targets };
        open = breakerFor(slot, profile, outcome.capacity, holdLimitMs(config, body));
      }
    } finally {
      if (counted !== null)
        counted.heldNow -= 1;
    }
  }
  async function slotRequest(req, url, config, body, slot, chained, guard, asked, profile) {
    const startMs = deps.now();
    let targets = guard ? chained : targetsInUse(chained, fallbackOn(config, slot));
    if (messagePathKind(url.pathname) === "count-tokens") {
      const first = targets[0];
      if (first === undefined || first.kind === "backend") {
        return {
          fallbacks: 0,
          response: anthropicError(404, "not_found_error", `count_tokens is not available for ${slot}; Claude Code estimates instead`),
          skipped: 0,
          target: first === undefined ? "none" : formatTarget(first)
        };
      }
      return chain(req, url, config, body, [first], slot, guard, asked);
    }
    const [firstTarget] = targets;
    const maker = firstTarget !== undefined && isThreadTurn(url.pathname, body) ? threadMaker(req, asked?.model ?? String(body.model), firstTarget) : null;
    const canAnswer = maker === null || targets.some((target) => target.kind === "anthropic" && sameModel(target.model, maker));
    const breaks = !guard && isModelCall(url.pathname) && canAnswer && breakerOn(config, slot);
    const probes = { count: 0 };
    let outcome = await chain(req, url, config, body, targets, slot, guard, asked, breaks ? holdMode(config, body, startMs, openBreakers.has(stateKeyFor(slot, profile)), probes) : null);
    if (breaks && outcome.capacity !== undefined && !req.signal.aborted) {
      const held = await holdRequest({ asked, body, probes, profile, req, slot, startMs, url }, config, targets, outcome);
      outcome = held.outcome;
      targets = held.targets;
    }
    const first = targets[0];
    if (breaks && outcome.breaker === undefined && !req.signal.aborted && outcome.response.ok) {
      closeBreaker(slot, profile, "answers again");
    }
    if (req.signal.aborted || first === undefined || outcome.breaker !== undefined)
      return outcome;
    if (first.kind === "anthropic" && outcome.target !== formatTarget(first)) {
      const limited = withoutContextSuffix(first.model);
      const limit = currentLimits(limitState, deps.now()).find(([model]) => model === limited);
      if (limit !== undefined)
        noteFallback(slot, limited, limit[1], outcome, profile);
    }
    if (asked === null || sameModel(outcome.target, asked.model))
      return outcome;
    if (outcome.response.ok)
      fellBack.add(asked.model);
    const answered = targets.find((target) => formatTarget(target) === outcome.target);
    if (answered?.kind !== "backend")
      return outcome;
    return { ...outcome, response: cleanAnswer(slot, outcome) };
  }
  function cleanAnswer(slot, outcome) {
    if (deps.fallbackAnswersAsIs === true)
      return outcome.response;
    const cleaned = cleanFallbackResponse(outcome.response, (changes) => {
      const kinds = [
        changes.marked > 0 ? "thinking blocks marked as the router's (removed on the way to a Claude model, their own signature given back on the way to a backend)" : "",
        changes.redacted > 0 ? "redacted_thinking blocks removed" : "",
        changes.ids > 0 ? "tool_use ids made safe" : ""
      ].filter((part) => part !== "");
      const text = `${slot}: ${outcome.target}'s answers: ${kinds.join(", ")}`;
      if (cleanedLogged.has(text))
        return;
      cleanedLogged.add(text);
      deps.log(`${text}; logged once per kind`);
    });
    if (cleaned.note !== null)
      deps.log(`WARN ${slot}: ${outcome.target}: ${cleaned.note}`);
    return cleaned.response;
  }
  function countedCheck(judged, noted) {
    const day = localDay(deps.now());
    return judged.then((outcome) => {
      noted(outcome);
      const side = answeredSide(outcome.target);
      recordSafetyCheck(safetyChecks, day, side);
      persistChecks();
      return {
        ...outcome,
        response: observedAnswer(outcome.response, (tokens) => {
          if (tokens === null || side === null)
            return;
          addCheckTokens(safetyChecks, day, side, tokens);
          persistChecks();
        })
      };
    });
  }
  function noteChecksDown(profile, why, claudeModel, outcome) {
    const key = stateKeyFor(JUDGE_SLOT, profile);
    const now = deps.now();
    const status = outcome.response.status;
    if (outcome.response.ok) {
      if (limitState.checksDown === undefined || !Object.hasOwn(limitState.checksDown, key))
        return;
      delete limitState.checksDown[key];
      withoutEmptyChecksDown(limitState);
      deps.log(`${key}: auto mode's safety checks get a verdict again; the failing record is over`);
      persist();
      return;
    }
    if (why === null || !capacityFailureStatus(status))
      return;
    const before = currentChecksDown(limitState, now).find(([stored]) => stored === key)?.[1];
    const limit = claudeModel === null || why === "chain-failed" || why !== "failed" && status !== 429 ? undefined : currentLimits(limitState, now).find(([id]) => id === claudeModel)?.[1];
    const record = {
      claim: limit?.claim ?? null,
      lastAt: now,
      resetsAt: dateHeldReset(limit?.resetsAt ?? null),
      since: before?.since ?? now,
      status,
      why
    };
    limitState.checksDown = { ...limitState.checksDown, [key]: record };
    if (before === undefined) {
      const claude = record.resetsAt === null ? "" : `; Claude's plan limit${record.claim === null ? "" : ` ${record.claim}`} resets ${new Date(record.resetsAt * 1000).toISOString()}`;
      deps.log(`WARN ${key}: auto mode's safety checks are failing (HTTP ${status}${claude}): ${checksDownCause(record)}; ${COMMAND} doctor says the fix`);
    }
    if (before === undefined || before.why !== why || before.status !== status || before.claim !== record.claim || before.resetsAt !== record.resetsAt || now - before.lastAt >= FALLBACK_SAVE_EVERY_MS) {
      persist();
    }
  }
  function observedAnswer(response, note) {
    const body = response.body;
    if (body === null) {
      note(null, null);
      return response;
    }
    const streaming = (response.headers.get("content-type") ?? "").includes("text/event-stream");
    const encoding = (response.headers.get("content-encoding") ?? "").trim().toLowerCase();
    const format = encoding === "" || encoding === "identity" ? null : decompressionFormat(encoding);
    const undecodable = encoding !== "" && encoding !== "identity" && format === null;
    const usage = new AnswerUsageReader(streaming);
    let broken = false;
    let decode = null;
    if (format !== null) {
      const decompressor = new DecompressionStream(format);
      const writer = decompressor.writable.getWriter();
      const done = (async () => {
        const decoded = decompressor.readable.getReader();
        for (;; ) {
          const step = await decoded.read();
          if (step.done)
            return;
          usage.push(step.value);
        }
      })().catch(() => {
        broken = true;
      });
      decode = { done, writer };
    }
    const reader = body.getReader();
    let ended = false;
    const finish = () => {
      if (ended)
        return;
      ended = true;
      const task = (async () => {
        if (undecodable) {
          note(null, null);
          return;
        }
        if (decode !== null) {
          try {
            await decode.writer.close();
          } catch {}
          await decode.done;
        }
        const tokens = usage.tokens();
        note(tokens, !streaming && broken ? "stream_error" : usage.outcome());
      })();
      deps.background?.(task);
    };
    const observed = new ReadableStream({
      cancel(reason) {
        broken = true;
        finish();
        return reader.cancel(reason);
      },
      async pull(controller) {
        let step;
        try {
          step = await reader.read();
        } catch (error) {
          controller.error(error);
          broken = true;
          finish();
          return;
        }
        if (step.done) {
          controller.close();
          finish();
          return;
        }
        controller.enqueue(step.value);
        if (undecodable)
          return;
        if (decode !== null) {
          decode.writer.write(step.value).catch(() => {});
          return;
        }
        usage.push(step.value);
      }
    });
    return new Response(observed, {
      headers: response.headers,
      status: response.status,
      statusText: response.statusText
    });
  }
  async function route(req, url, model, profile) {
    const config = configFor(profile);
    dropRemovedFallbacks(deps.getConfig());
    const kind = messagePathKind(url.pathname);
    const isMessages = req.method === "POST" && (isModelCall(url.pathname) || kind === "count-tokens");
    if (kind === "safeguards" || kind === "other-messages")
      noteSlotlessPath(url.pathname);
    if (isMessages && kind !== "thread-messages") {
      const type = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
      if (type !== "application/json" || !req.headers.has("anthropic-version")) {
        return refusal("cc-smart-dev-kit-router wants content-type: application/json and an anthropic-version header");
      }
    }
    const sent = req.method === "GET" || req.method === "HEAD" || req.body === null ? null : new Uint8Array(await req.arrayBuffer());
    let bytes = sent;
    const answerDirect = (result, observed) => {
      if (observed !== null && "response" in result) {
        observeClaude(observed, result.response, url.pathname);
      }
      if (isMessages && "response" in result && result.response.status >= 400) {
        logErrorAnswer(result.response.clone(), knownSecrets(req, config), `WARN anthropic answered ${result.response.status}`, observed === null ? undefined : signatureWarn(observed, result.response.status));
      }
      const response = "response" in result ? relayAnswer(result.response, null, "anthropic", config, url) : anthropicError(502, "api_error", `cc-smart-dev-kit-router: Anthropic did not answer (${result.failure})`);
      return { fallbacks: 0, response, skipped: 0, target: "anthropic" };
    };
    const direct = async (body = bytes, observed = null) => answerDirect(await send(req, anthropicUpstream(req, url, config, body), null), observed);
    if (!isMessages)
      return direct();
    const parsed = bytes === null ? null : parseBody(bytes);
    if (parsed === null) {
      if (kind === "thread-messages")
        return direct();
      return {
        fallbacks: 0,
        response: anthropicError(400, "invalid_request_error", "the request body is not a JSON object"),
        skipped: 0,
        target: "none"
      };
    }
    if (typeof parsed.model === "string") {
      model.name = parsed.model;
      noteSeenClaude(parsed.model);
    }
    const guard = isAutoModeGuard(parsed, config.aliases);
    model.guard = guard;
    const alias = resolveAlias(parsed.model, config.aliases);
    let body = parsed;
    if (alias !== null) {
      if (!aliasesLogged.has(alias.from)) {
        aliasesLogged.add(alias.from);
        deps.log(`alias ${printable(alias.from)} \u2192 ${printable(alias.to)} (from the config's aliases; logged once per name)`);
      }
      body = { ...parsed, model: alias.to };
      if (alias.to.startsWith("claude-"))
        body = fitForClaude(body, alias.to, guard);
      bytes = encoder.encode(JSON.stringify(body));
    }
    if (guard)
      model.name = `${model.name} (safety check)`;
    const serverTool = guard || alias !== null || resolveRoute(body.model, config).kind !== "anthropic" ? null : anthropicServerTool(body);
    if (serverTool !== null)
      return serverToolRoute(serverTool);
    const judgeTargets = guard ? judgeTargetsOf(config) : [];
    if (judgeTargets.length > 0)
      model.slot = JUDGE_SLOT;
    const standIn = judgeTargets.length === 0 && guard ? claudeFirstJudge() : null;
    const answered = judgeTargets.length > 0 ? slotRequest(req, url, config, body, JUDGE_SLOT, judgeTargets, true, null, profile) : standIn ?? claudeRoute();
    if (!guard || !isModelCall(url.pathname))
      return answered;
    const claudeModel = typeof body.model === "string" && body.model.startsWith("claude-") ? withoutContextSuffix(body.model) : null;
    const state = judgeStandInState(config);
    const why = judgeTargets.length > 0 ? "chain-failed" : standIn !== null ? "failed" : state === "ready" ? null : state;
    return countedCheck(answered, (outcome) => {
      noteChecksDown(profile, why, claudeModel, outcome);
    });
    async function serverToolRoute(tool) {
      const named = typeof body.model === "string" && body.model.startsWith("claude-") ? body.model : null;
      const result = await send(req, anthropicUpstream(req, url, config, sent), null);
      if (req.signal.aborted)
        return closed(result, serverToolTarget(tool));
      const status = "response" in result ? result.response.status : null;
      if (!isModelCall(url.pathname) || status !== null && !capacityFailureStatus(status)) {
        return { ...answerDirect(result, named), target: serverToolTarget(tool) };
      }
      let limit = null;
      if ("response" in result) {
        const upstream = result.response;
        limit = planUsageLimit(upstream.status, (name) => upstream.headers.get(name));
        if (named !== null)
          observeClaude(named, upstream, url.pathname);
        logErrorAnswer(upstream, knownSecrets(req, config), `WARN anthropic answered ${upstream.status} to a ${tool} request; the router answered with a note naming Tavily instead`);
      } else {
        const reason = maskedLine(result.failure, knownSecrets(req, config), SNIPPET_MAX);
        deps.log(`WARN anthropic did not answer a ${tool} request (${reason}); the router answered with a note naming Tavily instead`);
      }
      const text = claudeSearchNotice(tool, claudeUnavailableWords(status, limit));
      const streamed = body.stream === true;
      return {
        fallbacks: 0,
        response: new Response(streamed ? searchStreamAnswer(body.model, text) : searchMessageAnswer(body.model, text), {
          headers: {
            "cache-control": "no-cache",
            "content-type": streamed ? "text/event-stream" : "application/json"
          },
          status: 200
        }),
        skipped: 0,
        target: serverToolTarget(tool, status)
      };
    }
    function claudeFirstJudge() {
      if (!isModelCall(url.pathname) || judgeStandInState(config) !== "ready")
        return null;
      const standIns = workerJudgeTargets(config);
      const decided = resolveRequestRoute(body, config, true);
      if (decided.kind === "anthropic" && typeof body.model === "string") {
        const claude = { kind: "anthropic", model: withoutContextSuffix(body.model) };
        return chain(req, url, config, body, [claude, ...standIns], JUDGE_SLOT, true, {
          model: body.model,
          sent: bytes
        });
      }
      if (decided.kind === "slot") {
        return chain(req, url, config, body, [...decided.targets, ...standIns], JUDGE_SLOT, true, null);
      }
      return null;
    }
    function claudeRoute() {
      const found = guard || alias !== null ? null : familySlotFor(body.model);
      const familyRoute = found === null ? null : resolveRoute(found.slot, config);
      if (found !== null && familyRoute?.kind === "slot" && familyRoute.targets.length > 0) {
        model.slot = found.slot;
        return slotRequest(req, url, config, body, found.slot, familyRoute.targets, false, { model: found.model, sent }, profile);
      }
      const decided = resolveRequestRoute(body, config, guard);
      if (decided.kind === "anthropic") {
        const named = typeof body.model === "string" && body.model.startsWith("claude-");
        return named ? directClaude(String(body.model)) : direct(bytes, null);
      }
      if (decided.kind === "anthropic-as-sent")
        return direct(sent);
      if (decided.kind === "unknown-slot") {
        const slots = Object.keys(config.slots);
        const family = Object.hasOwn(FAMILY_SLOTS, decided.slot) ? FAMILY_SLOTS[decided.slot] : undefined;
        const message = family === undefined ? `cc-smart-dev-kit-router: "${decided.slot}" is not a slot in ${deps.configPath} (slots: ${slots.length > 0 ? slots.join(", ") : `none \u2014 run ${COMMAND} gateway setup`})` : `cc-smart-dev-kit-router: ${decided.slot} is off (no chain in ${deps.configPath}), and this request names the slot, not a Claude model: Claude Code's settings still send ${family} work to it. Run: ${COMMAND} gateway on (it stops that), or give the slot a chain: ${COMMAND} gateway slot ${decided.slot.replace(/^cc-smart-dev-kit-/, "")} <targets>`;
        return Promise.resolve({
          fallbacks: 0,
          response: anthropicError(guard ? 400 : REFUSAL_STATUS, "invalid_request_error", message),
          skipped: 0,
          target: "none"
        });
      }
      if (decided.kind === "slot") {
        model.slot = decided.slot;
        return slotRequest(req, url, config, body, decided.slot, decided.targets, guard, null, profile);
      }
      const target = decided.target;
      if (kind === "count-tokens") {
        return Promise.resolve({
          fallbacks: 0,
          response: anthropicError(404, "not_found_error", `count_tokens is not available for ${model.name}; Claude Code estimates instead`),
          skipped: 0,
          target: formatTarget(target)
        });
      }
      return chain(req, url, config, body, [target], model.name, guard);
    }
    function directClaude(name) {
      const target = { kind: "anthropic", model: name };
      const refused = threadTurnRefusal(req, url, body, target, name, target, name);
      if (refused !== null) {
        return Promise.resolve({
          fallbacks: 0,
          response: refused,
          skipped: 0,
          target: printable(name)
        });
      }
      const answered = direct(bytes, name);
      if (!isThreadCreate(body))
        return answered;
      return answered.then((outcome) => {
        noteThreadMade(req, url, body, name, name, outcome.response);
        return outcome;
      });
    }
  }
  const backendListings = new Map;
  const listingLoads = new Set;
  const listingErrors = new Set;
  function backendPrice(backend, model) {
    const cached = backendListings.get(backend);
    const stale = cached === undefined || deps.now() - cached.at >= PRICE_REFRESH_MS;
    if (stale && deps.listModels !== undefined && !listingLoads.has(backend)) {
      const entry = deps.getConfig().backends[backend];
      if (entry !== undefined) {
        listingLoads.add(backend);
        const load = deps.listModels;
        const task = load({ apiKey: entry.apiKey, baseUrl: entry.baseUrl }).then((models) => {
          backendListings.set(backend, { at: deps.now(), models });
        }).catch((error) => {
          const message = messageOf(error);
          if (!listingErrors.has(message)) {
            listingErrors.add(message);
            deps.log(`WARN cannot read ${backend}'s model list for history prices: ${message}`);
          }
          backendListings.set(backend, { at: deps.now(), models: [] });
        }).finally(() => {
          listingLoads.delete(backend);
        });
        deps.background?.(task.then(() => {}));
      }
    }
    return cached === undefined ? null : priceFromModels(cached.models, model);
  }
  function costOf(target, asked, tokens) {
    if (tokens === null)
      return null;
    if (target.startsWith("claude-"))
      return claudeCost(target, tokens);
    if (target === "anthropic" || target.startsWith("anthropic "))
      return claudeCost(asked, tokens);
    const parsed = parseTarget(target);
    if ("target" in parsed && parsed.target.kind === "backend") {
      const price = backendPrice(parsed.target.backend, parsed.target.model);
      return price === null ? null : backendCost(price, tokens);
    }
    return null;
  }
  function noteSlotlessPath(pathname) {
    const path = printable(pathWithoutIds(pathname));
    if (slotlessPathsLogged.has(path) || slotlessPathsLogged.size >= NAMED_PATHS_MAX)
      return;
    slotlessPathsLogged.add(path);
    deps.log(`${path} goes to Anthropic as sent, on your Claude login: no slot takes this path (logged once per path)`);
  }
  return async function handle(req) {
    const startMs = deps.now();
    const url = new URL(req.url);
    const profilePath = profileFromPath(url.pathname);
    const profile = profilePath.name;
    const requestedPath = url.pathname;
    if (profile !== null)
      url.pathname = profilePath.path;
    const model = {
      guard: false,
      name: "-",
      slot: null
    };
    const line = (outcome) => `${new Date(startMs).toISOString()} ${req.method} ${printable(requestedPath)} ${printable(model.name)} \u2192 ${outcome.target} ${outcome.response.status} ${deps.now() - startMs}ms ${outcome.breaker === undefined ? `fallbacks=${outcome.fallbacks}${outcome.skipped > 0 ? ` skipped=${outcome.skipped}` : ""}` : `${outcome.breaker.held ? "held" : "not-held"} probes=${outcome.breaker.probes}`}${outcome.effortPinned === true ? ` effort=${outcome.effort} pinned` : ""}`;
    const host = (req.headers.get("host") ?? "").toLowerCase();
    if (req.headers.has("origin") || !allowedHosts.has(host)) {
      const outcome = refusal("cc-smart-dev-kit-router accepts requests from this machine only");
      deps.log(line(outcome));
      return outcome.response;
    }
    if (req.method === "GET" && url.pathname === HEALTH_PATH) {
      const machine = deps.getConfig();
      return Response.json({
        breakers: breakersNow(),
        cooling: coolingNow(),
        fallbacks: stats.fallbacks,
        features: ROUTER_FEATURES,
        ok: true,
        port: deps.port,
        profiles: profileNames(machine),
        recent,
        requests: stats.requests,
        seenClaude: limitState.seenClaude ?? {},
        slots: machine.slots,
        uptimeSec: Math.floor((deps.now() - startedAt) / 1000)
      });
    }
    stats.requests += 1;
    let outcome;
    try {
      outcome = await route(req, url, model, profile);
    } catch (error) {
      deps.log(`ERROR ${req.method} ${printable(requestedPath)}: ${messageOf(error)}`);
      outcome = {
        fallbacks: 0,
        response: anthropicError(500, "api_error", "cc-smart-dev-kit-router failed on this request; see its log"),
        skipped: 0,
        target: "none"
      };
    }
    stats.fallbacks += outcome.fallbacks;
    deps.log(line(outcome));
    recent.push({
      ...outcome.effortPinned === true ? { effort: outcome.effort, effortPinned: true } : {},
      at: startMs,
      ms: deps.now() - startMs,
      nextTarget: outcome.fallbacks > 0,
      slot: model.slot,
      status: outcome.response.status,
      target: printable(outcome.target)
    });
    if (recent.length > RECENT_MAX)
      recent.shift();
    if (req.method === "POST" && isModelCall(url.pathname) && !model.guard && deps.history?.enabled() === true) {
      const answered = outcome;
      const row = {
        agent: sessionIdOf(req.headers, "x-claude-code-agent-id"),
        at: startMs,
        breaker: answered.breaker === undefined ? null : answered.breaker.held ? "held" : "not-held",
        model: model.name,
        ms: deps.now() - startMs,
        nextTarget: answered.fallbacks > 0 ? printable(answered.target) : null,
        profile: profile === null ? null : printable(profile, 64),
        session: sessionIdOf(req.headers),
        slot: model.slot,
        status: answered.response.status,
        target: printable(answered.target)
      };
      outcome = {
        ...answered,
        response: observedAnswer(answered.response, (tokens, ended) => {
          deps.history?.record({
            ...row,
            outcome: answered.response.ok ? ended : null,
            cost: costOf(answered.target, model.name, tokens),
            tokens
          });
        })
      };
    }
    return outcome.response;
  };
}
function writeStateFile(file, text, facts) {
  mkdirSync4(dirname3(file), { mode: 448, recursive: true });
  atomicWrite(file, text, 384, undefined, { ...facts, retry: false });
}
async function startRouter(paths, env = process.env) {
  const log = (line) => console.log(line);
  const configPath = paths.gatewayConfigFile;
  const statePath = paths.gatewayStateFile;
  const source = watchConfig(configPath, log);
  const configPort = source.get().port;
  const readState = (file) => {
    try {
      return readFileSync3(file, "utf8");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return null;
      throw error;
    }
  };
  const shutdown = new AbortController;
  const history = createHistoryWriter({
    file: paths.historyDbFile,
    log,
    retentionDays: () => historyRetentionDays(source.get())
  });
  const handlerFor = (port) => createRouter({
    configPath,
    fetch: (url, init) => fetch(url, init),
    getConfig: () => source.get(),
    history,
    listModels: (backend) => listModels(backend.baseUrl, backend.apiKey).then((listed) => ("models" in listed) ? listed.models : []),
    loadSafetyChecks: () => readState(paths.safetyChecksFile),
    loadState: () => readState(statePath),
    log,
    now: () => Date.now(),
    port,
    saveSafetyChecks: (text) => writeStateFile(paths.safetyChecksFile, text),
    saveState: (text) => writeStateFile(statePath, text),
    shutdown: shutdown.signal
  });
  const fd = inheritedListenFd(env, process.pid);
  for (const name of LISTEN_VARS)
    delete env[name];
  if (fd === null) {
    const server = Bun.serve({
      fetch: handlerFor(configPort),
      hostname: "127.0.0.1",
      idleTimeout: 0,
      port: configPort
    });
    log(`cc-smart-dev-kit-router listening on http://127.0.0.1:${configPort} (config ${configPath})`);
    process.once("SIGTERM", () => {
      log(`SIGTERM: finishing ${server.pendingRequests} request(s), then exiting`);
      shutdown.abort();
      exitWhenDone(server.stop(false), log, () => history.close());
    });
    return;
  }
  const inner = innerSocketPath(env, process.pid);
  let innerReady = () => {};
  const ready = new Promise((resolve) => {
    innerReady = resolve;
  });
  const relay = await listenOnFd(fd, ready, log);
  if (relay.port !== configPort) {
    log(`WARN the socket listens on port ${relay.port}, the config says ${configPort}: serving on ${relay.port}. Run: cc-smart-dev-kit gateway setup`);
  }
  const server = serveUnix(inner.path, handlerFor(relay.port));
  innerReady(inner.path);
  log(`cc-smart-dev-kit-router listening on http://127.0.0.1:${relay.port} (the socket systemd holds; config ${configPath})`);
  process.once("SIGTERM", () => {
    log(`SIGTERM: finishing ${server.pendingRequests} request(s), then exiting; new connections wait in the socket for the next router`);
    shutdown.abort();
    const drain = relay.drain();
    const stopped = drain.connected.then(() => server.stop(false));
    exitWhenDone(Promise.all([stopped, drain.closed]), log, () => {
      inner.cleanup();
      history.close();
    });
  });
}
function exitWhenDone(done, log, cleanup) {
  done.then(() => {
    cleanup();
    process.exit(0);
  }, (error) => {
    log(`ERROR while stopping: ${messageOf(error)}`);
    cleanup();
    process.exit(1);
  });
}

// src/entries/router.ts
var tooOld = bunTooOld(Bun.version, process.execPath);
if (tooOld === null) {
  await startRouter(routerPaths());
} else {
  console.error(`cc-smart-dev-kit-router: ${tooOld} Upgrade this Bun, then run: ${COMMAND} gateway setup (systemd gives up after 5 failed starts, so an upgrade alone is not enough: it clears that limit with reset-failed and starts the router again)`);
  process.exitCode = 1;
}
