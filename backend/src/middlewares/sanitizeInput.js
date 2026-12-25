const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const isOperatorKey = (key) =>
  typeof key === "string" &&
  (key.startsWith("$") || key.includes(".") || PROTO_KEYS.has(key));

const scrubValue = (value, onScrub) => {
  if (Array.isArray(value)) {
    for (let i = value.length - 1; i >= 0; i -= 1) {
      if (value[i] !== null && typeof value[i] === "object") scrubValue(value[i], onScrub);
    }
    return value;
  }
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) {
      if (isOperatorKey(key) || PROTO_KEYS.has(key)) {
        delete value[key];
        onScrub(key);
      } else {
        scrubValue(value[key], onScrub);
      }
    }
  }
  return value;
};

const isDangerousQueryKey = (key) =>
  key.startsWith("$") ||
  key.includes(".") ||
  key.includes("[") ||
  key.includes("]") ||
  PROTO_KEYS.has(key);

const cleanQueryString = (url) => {
  const qIndex = url.indexOf("?");
  if (qIndex === -1) return { url, scrubbed: [] };
  const params = new URLSearchParams(url.slice(qIndex + 1));
  const scrubbed = [];
  const kept = new URLSearchParams();
  for (const [key, value] of params) {
    if (isDangerousQueryKey(key)) {
      scrubbed.push(key);
      continue;
    }
    kept.append(key, value);
  }
  if (scrubbed.length === 0) return { url, scrubbed };
  const qs = kept.toString();
  return { url: url.slice(0, qIndex) + (qs ? `?${qs}` : ""), scrubbed };
};

const sanitizeInput = (req, _res, next) => {
  const scrubbed = [];
  const onScrub = (key) => scrubbed.push(key);

  try {
    if (req.body && typeof req.body === "object") scrubValue(req.body, onScrub);
    if (req.params && typeof req.params === "object") scrubValue(req.params, onScrub);

    if (typeof req.url === "string" && req.url.includes("?")) {
      const { url, scrubbed: qsScrubbed } = cleanQueryString(req.url);
      if (qsScrubbed.length > 0) {
        req.url = url;
        scrubbed.push(...qsScrubbed.map((k) => `query:${k}`));
      }
    }

    if (scrubbed.length > 0 && req.log) {
      req.log.warn({ scrubbed, id: req.id }, "[sanitize] stripped operator keys");
    }
  } catch {
    void 0;
  }
  next();
};

export default sanitizeInput;
