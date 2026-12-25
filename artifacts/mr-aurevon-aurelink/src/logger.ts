type Level = "debug" | "info" | "warn" | "error";
const ranks: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = ranks[(process.env.LOG_LEVEL || "info") as Level] ?? 20;
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v]) =>
    [k, /token|secret|password|authorization|api.?key/i.test(k) ? "[REDACTED]" : redact(v)]));
  return value;
}
function emit(level: Level, message: string, data?: unknown) {
  if (ranks[level] < threshold) return;
  console.log(JSON.stringify({time:new Date().toISOString(),level,message,...(data === undefined ? {} : {data:redact(data)})}));
}
export const log = {
  debug:(m:string,d?:unknown)=>emit("debug",m,d), info:(m:string,d?:unknown)=>emit("info",m,d),
  warn:(m:string,d?:unknown)=>emit("warn",m,d), error:(m:string,d?:unknown)=>emit("error",m,d)
};
