// Builds the sandboxed srcDoc for the live preview.
// Static sites (index.html + css + js) are inlined into index.html.
// React projects are compiled inside the iframe with Babel and mounted with
// React 18 from a CDN, so a multi-file .jsx workspace can actually run.

const REACT_CDN = "https://unpkg.com/react@18.3.1/umd/react.production.min.js";
const REACT_DOM_CDN = "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js";
const BABEL_CDN = "https://unpkg.com/@babel/standalone@7.25.6/babel.min.js";

const CODE_FILE = /\.(jsx?|tsx?)$/i;
const STYLE_FILE = /\.(css|scss|sass|less)$/i;
const ENTRY_CANDIDATES = [
  "src/main.jsx",
  "src/main.tsx",
  "src/index.jsx",
  "src/index.tsx",
  "src/App.jsx",
  "src/app.jsx",
  "main.jsx",
  "index.jsx",
  "App.jsx",
  "app.jsx",
];

const EMPTY_HTML = `<!DOCTYPE html>
<html>
  <head>
    <title>Preview</title>
  </head>
  <body style="
    margin:0;
    background:#0a0a0c;
    color:#999;
    font-family:Arial, sans-serif;
    display:flex;
    justify-content:center;
    align-items:center;
    height:100vh;
  ">
    <div style="text-align:center;">
      <h3 style="margin:0 0 6px;">Nothing to preview yet</h3>
      <p style="margin:0; font-size:13px; color:#666;">
        Create an index.html file (or a React entry such as src/main.jsx) to preview your project.
      </p>
    </div>
  </body>
</html>`;

/**
 * Flattens the project tree into workspace-relative paths, matching the paths
 * the AI writes (the single top-level folder is the project root).
 */
export const collectFiles = (tree) => {
  const files = {};

  const walk = (items, prefix) => {
    const list = Array.isArray(items) ? items : items ? [items] : [];

    for (const item of list) {
      const name = item?.name;
      if (!name) continue;

      const path = prefix ? `${prefix}/${name}` : name;

      if (item.type === "folder") {
        walk(item.children, path);
      } else {
        files[path] = String(item.content ?? "");
      }
    }
  };

  const roots = Array.isArray(tree) ? tree : tree ? [tree] : [];
  const singleRoot = roots.length === 1 && roots[0]?.type === "folder";

  if (singleRoot) walk(roots[0].children, "");
  else walk(roots, "");

  return files;
};

const isReactProject = (files) => {
  if (Object.keys(files).some((path) => /\.(jsx|tsx)$/i.test(path))) return true;

  const manifest = files["package.json"] || Object.entries(files).find(([path]) => path.endsWith("package.json"))?.[1];
  if (!manifest) return false;

  try {
    const parsed = JSON.parse(manifest);
    return Boolean(parsed?.dependencies?.react || parsed?.devDependencies?.react);
  } catch {
    return /"react"\s*:/.test(manifest);
  }
};

const pickEntry = (files) => {
  const found = ENTRY_CANDIDATES.find((path) => files[path] !== undefined);
  if (found) return found;

  const mounting = Object.keys(files).find(
    (path) => /\.(jsx|tsx)$/i.test(path) && /createRoot|ReactDOM\.render/.test(files[path])
  );
  if (mounting) return mounting;

  return Object.keys(files).find((path) => /\.(jsx|tsx)$/i.test(path)) || null;
};

const escapeForScript = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

const baseStyles = `
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; }
    body { font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
`;

const errorOverlayStyles = `
    .pv-error {
      position: fixed; inset: 0; z-index: 2147483647; overflow: auto;
      background: #0b0b0f; color: #e5e7eb; padding: 28px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .pv-error h1 { margin: 0 0 12px; font-size: 15px; color: #fca5a5; letter-spacing: .01em; }
    .pv-error pre { margin: 0; white-space: pre-wrap; font-size: 12.5px; line-height: 1.65; color: #cbd5e1; }
    .pv-error p { margin: 14px 0 0; font-size: 12px; color: #71717a; font-family: system-ui, sans-serif; }
`;

const staticDocument = (files) => {
  let html = "";
  let css = "";
  let js = "";

  Object.keys(files)
    .sort()
    .forEach((path) => {
      const fileName = path.split("/").pop()?.toLowerCase() || "";
      const content = files[path] || "";

      if (fileName === "index.html") {
        if (!html || path.split("/").length === 1) html = content;
      }

      if (STYLE_FILE.test(fileName)) css += `\n${content}`;
      if (fileName.endsWith(".js")) js += `\n${content}`;
    });

  if (!html) return EMPTY_HTML;

  if (css) {
    html = html.includes("</head>")
      ? html.replace("</head>", `<style>${css}</style></head>`)
      : `<style>${css}</style>${html}`;
  }

  if (js) {
    html = html.includes("</body>")
      ? html.replace("</body>", `<script>${js}<\/script></body>`)
      : `${html}<script>${js}<\/script>`;
  }

  return html;
};

const RUNTIME = `
(function () {
  var files = JSON.parse(document.getElementById("preview-files").textContent);
  var entry = window.__PREVIEW_ENTRY__;
  var React = window.React;
  var ReactDOM = window.ReactDOM;

  function showError(title, detail) {
    var existing = document.querySelector(".pv-error");
    if (existing) existing.remove();

    var box = document.createElement("div");
    box.className = "pv-error";

    var heading = document.createElement("h1");
    heading.textContent = title;

    var body = document.createElement("pre");
    body.textContent = String(detail || "Unknown error");

    var hint = document.createElement("p");
    hint.textContent = "Fix the file in the editor and the preview reloads automatically.";

    box.appendChild(heading);
    box.appendChild(body);
    box.appendChild(hint);
    document.body.appendChild(box);
  }

  if (!React || !ReactDOM || !window.Babel) {
    showError(
      "React preview could not start",
      "React 18 and Babel are loaded from unpkg.com, so the live preview needs an internet connection."
    );
    return;
  }

  var jsxRuntime = {
    Fragment: React.Fragment,
    jsx: function (type, props, key) {
      return React.createElement(type, key === undefined ? props : Object.assign({}, props, { key: key }));
    },
    jsxs: function (type, props, key) {
      return React.createElement(type, key === undefined ? props : Object.assign({}, props, { key: key }));
    },
  };

  var cache = {};

  function normalize(path) {
    var parts = path.split("/");
    var stack = [];

    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i];
      if (!part || part === ".") continue;
      if (part === "..") stack.pop();
      else stack.push(part);
    }

    return stack.join("/");
  }

  function dirname(path) {
    var index = path.lastIndexOf("/");
    return index === -1 ? "" : path.slice(0, index);
  }

  function resolveFile(spec, from) {
    var base;

    if (spec.charAt(0) === ".") {
      base = normalize((dirname(from) ? dirname(from) + "/" : "") + spec);
    } else if (spec.charAt(0) === "/") {
      base = normalize(spec);
    } else {
      base = normalize(spec);
    }

    var candidates = [
      base,
      base + ".jsx",
      base + ".js",
      base + ".tsx",
      base + ".ts",
      base + ".json",
      base + "/index.jsx",
      base + "/index.js",
    ];

    for (var i = 0; i < candidates.length; i += 1) {
      if (files[candidates[i]] !== undefined) return candidates[i];
    }

    return null;
  }

  function requireFrom(from) {
    return function (spec) {
      if (spec === "react") return React;
      if (spec === "react-dom") return ReactDOM;
      if (spec === "react-dom/client") {
        return { createRoot: ReactDOM.createRoot, hydrateRoot: ReactDOM.hydrateRoot };
      }
      if (spec === "react/jsx-runtime" || spec === "react/jsx-dev-runtime") return jsxRuntime;
      if (/\\.(css|scss|sass|less|png|jpe?g|svg|gif|webp|ico|json)$/i.test(spec)) {
        var assetPath = resolveFile(spec, from);
        if (assetPath && /\\.json$/i.test(assetPath)) return loadModule(assetPath);
        if (assetPath) return {};
        if (spec.charAt(0) !== "." && spec.charAt(0) !== "/") return {};
      }

      var path = resolveFile(spec, from);
      if (path) return loadModule(path);

      if (spec.charAt(0) !== "." && spec.charAt(0) !== "/") {
        throw new Error(
          'The live preview runs React and your own files only, so the package "' +
            spec +
            '" cannot be loaded here. Replace it with React, inline SVG icons or a local file.'
        );
      }

      throw new Error('Cannot find module "' + spec + '" imported from ' + from);
    };
  }

  function loadModule(path) {
    if (cache[path]) return cache[path].exports;

    var source = files[path];
    var module = { exports: {} };
    cache[path] = module;

    if (/\\.json$/i.test(path)) {
      module.exports = JSON.parse(source);
      return module.exports;
    }

    if (!/\\.(jsx?|tsx?)$/i.test(path)) return module.exports;

    var presets = [];
    var isTypeScript = /\\.tsx?$/i.test(path);

    if (isTypeScript) {
      presets.push(["typescript", { allExtensions: true, isTSX: /\\.tsx$/i.test(path) }]);
    }
    presets.push(["react", { runtime: "automatic" }]);

    var compiled = window.Babel.transform(source, {
      filename: path,
      presets: presets,
      plugins: ["transform-modules-commonjs"],
      sourceType: "module",
      retainLines: true,
    }).code;

    var factory = new Function("require", "module", "exports", "React", compiled);
    factory(requireFrom(path), module, module.exports, React);

    return module.exports;
  }

  window.addEventListener("error", function (event) {
    showError("Runtime error", event.message || "The app crashed while running.");
  });

  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    showError("Unhandled promise rejection", (reason && reason.message) || reason);
  });

  var root = document.getElementById("root");

  try {
    var exported = loadModule(entry);
    var RootComponent = exported && (exported.default || exported.App);
    var mountsItself = /createRoot\\s*\\(/.test(files[entry] || "");

    if (!mountsItself && typeof RootComponent === "function" && root && !root.childNodes.length) {
      ReactDOM.createRoot(root).render(React.createElement(RootComponent));
    }
  } catch (error) {
    showError("Preview error", (error && error.stack) || error);
  }
})();
`;

const reactDocument = (files, entry) => {
  const css = Object.keys(files)
    .filter((path) => STYLE_FILE.test(path))
    .map((path) => files[path] || "")
    .join("\n");

  const payload = escapeForScript(files);

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Preview</title>
    <style>${baseStyles}${errorOverlayStyles}${css}</style>
  </head>
  <body>
    <div id="root"></div>
    <script>window.__PREVIEW_ENTRY__ = ${JSON.stringify(entry)};</script>
    <script id="preview-files" type="application/json">${payload}</script>
    <script src="${REACT_CDN}"><\/script>
    <script src="${REACT_DOM_CDN}"><\/script>
    <script src="${BABEL_CDN}"><\/script>
    <script>${RUNTIME}<\/script>
  </body>
</html>`;
};

export const buildPreviewDocument = (tree) => {
  const files = collectFiles(tree);
  const entry = isReactProject(files) ? pickEntry(files) : null;

  return entry ? reactDocument(files, entry) : staticDocument(files);
};
