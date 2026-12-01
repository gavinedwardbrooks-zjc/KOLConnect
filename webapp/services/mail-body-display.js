(function createMailBodyDisplay(global) {
  "use strict";

  const HEADER_PATTERNS = [
    /^on .+wrote:\s*$/i,
    /^.+\s在.+写道[：:]\s*$/,
    /^-{2,}\s*original message\s*-{2,}\s*$/i,
    /^_{5,}$/,
    /^from:\s.+$/i,
  ];

  function splitQuotedBody(value) {
    const text = String(value || "");
    const lines = text.split(/\r?\n/);
    let index = -1;
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (line.startsWith(">") || HEADER_PATTERNS.some(pattern => pattern.test(line))) {
        index = i;
        break;
      }
    }
    if (index < 0) return { main: text, quoted: "" };
    return {
      main: lines.slice(0, index).join("\n").replace(/\s+$/, ""),
      quoted: lines.slice(index).join("\n").replace(/^\s+/, ""),
    };
  }

  const api = { splitQuotedBody };
  global.KOLConnectMailBodyDisplay = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
