import File from "../../file/models/file.model.js";

const LANGUAGE_BY_EXTENSION = {
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    ts: "typescript",
    tsx: "typescript",
    json: "json",
    css: "css",
    scss: "scss",
    html: "html",
    md: "markdown",
    py: "python",
    yml: "yaml",
    yaml: "yaml",
    sh: "shell",
    txt: "plaintext",
};

export const TOOL_DEFINITIONS = [
    {
        type: "function",
        function: {
            name: "list_files",
            description:
                "List every file and folder path in the project workspace. Use this first when you need to know what already exists.",
            parameters: { type: "object", properties: {}, required: [] },
        },
    },
    {
        type: "function",
        function: {
            name: "read_file",
            description: "Read the full content of an existing file in the workspace.",
            parameters: {
                type: "object",
                properties: {
                    path: {
                        type: "string",
                        description: "Workspace relative path, for example src/App.jsx",
                    },
                },
                required: ["path"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "create_file",
            description:
                "Create a new file with complete content. Missing parent folders are created automatically. Prefer writing whole files over fragments.",
            parameters: {
                type: "object",
                properties: {
                    path: {
                        type: "string",
                        description: "Workspace relative path, for example index.html",
                    },
                    content: {
                        type: "string",
                        description: "The complete file content.",
                    },
                },
                required: ["path", "content"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "update_file",
            description:
                "Replace the full content of an existing file. Always read the file first so unrelated code is not lost.",
            parameters: {
                type: "object",
                properties: {
                    path: { type: "string", description: "Workspace relative path" },
                    content: { type: "string", description: "The complete new file content" },
                },
                required: ["path", "content"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "delete_file",
            description: "Delete a file or folder (and everything inside it) from the workspace.",
            parameters: {
                type: "object",
                properties: {
                    path: { type: "string", description: "Workspace relative path" },
                },
                required: ["path"],
            },
        },
    },
    {
        type: "function",
        function: {
            name: "create_folder",
            description: "Create an empty folder in the workspace.",
            parameters: {
                type: "object",
                properties: {
                    path: { type: "string", description: "Workspace relative folder path" },
                },
                required: ["path"],
            },
        },
    },
];

const normalizePath = (value) =>
    String(value || "")
        .replace(/\\/g, "/")
        .split("/")
        .map((part) => part.trim())
        .filter((part) => part && part !== "." && part !== "..")
        .join("/");

const toPlain = (document) =>
    typeof document.toObject === "function" ? document.toObject() : document;

const languageFor = (name) => {
    const extension = String(name).split(".").pop()?.toLowerCase() || "";
    return LANGUAGE_BY_EXTENSION[extension] || "plaintext";
};

/**
 * Builds a path index over the flat File documents of one project.
 * The root folder is the project itself, so it is not part of file paths.
 */
const indexWorkspace = (files) => {
    const byId = new Map();
    const order = [];

    for (const document of files) {
        const node = { ...toPlain(document), children: [] };
        byId.set(String(node._id), node);
        order.push(node);
    }

    for (const node of order) {
        if (node.parentId && byId.has(String(node.parentId))) {
            byId.get(String(node.parentId)).children.push(node);
        }
    }

    const root = order.find((node) => !node.parentId) || null;

    const pathOf = (node) => {
        const parts = [];
        let current = node;

        while (current) {
            if (!current.parentId && root && String(current._id) === String(root._id)) {
                break;
            }
            parts.unshift(current.name);
            current = current.parentId ? byId.get(String(current.parentId)) : null;
        }

        return parts.join("/");
    };

    const nodes = new Map();
    for (const node of order) {
        if (root && String(node._id) === String(root._id)) continue;
        const path = pathOf(node);
        if (path) nodes.set(path, node);
    }

    return { root, byId, nodes, order };
};

export const createWorkspace = async ({ projectId, ownerId, projectName }) => {
    const load = async () => {
        const files = await File.find({ projectId, owner: ownerId, isDeleted: false }).sort({
            name: 1,
            type: -1,
        });
        return indexWorkspace(files);
    };

    let index = await load();

    const pathOfNode = (node) => {
        const parts = [];
        let current = node;

        while (current) {
            if (
                !current.parentId &&
                index.root &&
                String(current._id) === String(index.root._id)
            ) {
                break;
            }
            parts.unshift(current.name);
            current = current.parentId ? index.byId.get(String(current.parentId)) : null;
        }

        return parts.join("/");
    };

    // Keeps the in-memory index in sync without re-reading every project file.
    const addNode = (document) => {
        const node = { ...toPlain(document), children: [] };
        index.byId.set(String(node._id), node);
        index.order.push(node);

        const parent = node.parentId ? index.byId.get(String(node.parentId)) : null;
        if (parent) parent.children.push(node);
        else if (!index.root) index.root = node;

        const path = pathOfNode(node);
        if (path) index.nodes.set(path, node);

        return node;
    };

    const removeNode = (nodeId) => {
        const key = String(nodeId);
        const node = index.byId.get(key);
        if (!node) return;

        const path = pathOfNode(node);
        if (path && index.nodes.get(path) === node) index.nodes.delete(path);

        const parent = node.parentId ? index.byId.get(String(node.parentId)) : null;
        if (parent) {
            parent.children = parent.children.filter((child) => String(child._id) !== key);
        }

        index.byId.delete(key);
        index.order = index.order.filter((entry) => String(entry._id) !== key);
        if (index.root && String(index.root._id) === key) index.root = null;
    };

    const resolve = (rawPath) => {
        const path = normalizePath(rawPath);
        if (!path) throw new Error("A file path is required");

        if (index.nodes.has(path)) {
            return { path, node: index.nodes.get(path) };
        }

        // The model sometimes prefixes paths with the project folder name.
        const rootName = index.root?.name;
        if (rootName && path.startsWith(`${rootName}/`)) {
            const trimmed = path.slice(rootName.length + 1);
            return { path: trimmed, node: index.nodes.get(trimmed) };
        }

        return { path, node: undefined };
    };

    const ensureRoot = async () => {
        if (index.root) return index.root;

        const root = await File.create({
            owner: ownerId,
            projectId,
            name: projectName || "workspace",
            type: "folder",
            parentId: null,
        });

        const added = addNode(root);
        return index.root || added;
    };

    const ensureFolderPath = async (segments) => {
        if (!segments.length) return String((await ensureRoot())._id);

        let parentId = String((await ensureRoot())._id);
        let currentPath = "";

        for (const segment of segments) {
            currentPath = currentPath ? `${currentPath}/${segment}` : segment;
            const existing = index.nodes.get(currentPath);

            if (existing) {
                if (existing.type !== "folder") {
                    throw new Error(`${currentPath} already exists and is a file`);
                }
                parentId = String(existing._id);
                continue;
            }

            const folder = await File.create({
                owner: ownerId,
                projectId,
                name: segment,
                type: "folder",
                parentId,
            });

            parentId = String(addNode(folder)._id);
        }

        return parentId;
    };

    const list = async () => {
        const items = [...index.nodes.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([path, node]) => (node.type === "folder" ? `${path}/` : path));

        return items.length ? items.join("\n") : "(the workspace is empty)";
    };

    const read = async (rawPath) => {
        const { path, node } = resolve(rawPath);
        if (!node) return `No file exists at ${path}. Use list_files to see the workspace.`;

        if (node.type === "folder") {
            const children = [...index.nodes.entries()]
                .filter(([childPath]) => childPath.startsWith(`${path}/`))
                .map(([childPath, child]) =>
                    childPath.slice(path.length + 1).includes("/")
                        ? null
                        : `${childPath}${child.type === "folder" ? "/" : ""}`
                )
                .filter(Boolean);

            return `${path}/ contains:\n${children.join("\n") || "(empty)"}`;
        }

        const content = String(node.content || "");
        const clipped =
            content.length > 16000
                ? `${content.slice(0, 16000)}\n\n[... file truncated at 16000 characters ...]`
                : content;

        return `// ${path}\n${clipped}`;
    };

    const createFile = async (rawPath, content) => {
        const { path, node } = resolve(rawPath);
        if (!path) throw new Error("A file path is required");

        const segments = path.split("/");
        const name = segments.pop();
        const parentId = await ensureFolderPath(segments);

        if (node && node.type === "folder") {
            throw new Error(`${path} is a folder, not a file`);
        }

        if (node) {
            node.content = String(content ?? "");
            node.size = String(content ?? "").length;
            node.language = languageFor(name);
            const document = await File.findByIdAndUpdate(
                node._id,
                {
                    content: node.content,
                    size: node.size,
                    language: node.language,
                },
                { new: true }
            );
            node.content = String(content ?? "");
            node.size = String(content ?? "").length;
            node.language = languageFor(name);
            return `Updated existing file ${path} (${document?.size || 0} characters).`;
        }

        const file = await File.create({
            owner: ownerId,
            projectId,
            name,
            type: "file",
            content: String(content ?? ""),
            language: languageFor(name),
            extension: name.includes(".") ? name.split(".").pop() : "",
            size: String(content ?? "").length,
            parentId,
        });

        addNode(file);
        return `Created ${path} (${file.size} characters).`;
    };

    const updateFile = async (rawPath, content) => {
        const { path, node } = resolve(rawPath);
        if (!node || node.type !== "file") {
            throw new Error(`No file exists at ${path}. Use create_file to add it.`);
        }

        const value = String(content ?? "");
        await File.findByIdAndUpdate(node._id, {
            content: value,
            size: value.length,
            language: languageFor(node.name),
        });

        node.content = value;
        node.size = value.length;
        return `Updated ${path} (${value.length} characters).`;
    };

    const deletePath = async (rawPath) => {
        const { path, node } = resolve(rawPath);
        if (!node) throw new Error(`No file or folder exists at ${path}`);

        if (node.type === "folder") {
            const descendants = [...index.nodes.entries()]
                .filter(([childPath]) => childPath === path || childPath.startsWith(`${path}/`))
                .map(([, child]) => child._id);

            await File.updateMany({ _id: { $in: descendants } }, { isDeleted: true });

            const prefix = `${path}/`;
            for (const key of [...index.nodes.keys()]) {
                if (key === path || key.startsWith(prefix)) index.nodes.delete(key);
            }

            for (const id of descendants) removeNode(id);
            return `Deleted folder ${path} with ${descendants.length - 1} item(s) inside.`;
        }

        await File.findByIdAndUpdate(node._id, { isDeleted: true });
        removeNode(node._id);
        return `Deleted ${path}.`;
    };

    const createFolder = async (rawPath) => {
        const path = normalizePath(rawPath);
        if (!path) throw new Error("A folder path is required");

        const segments = path.split("/");
        if (index.nodes.get(path)) return `${path} already exists.`;

        await ensureFolderPath(segments);
        return `Created folder ${path}.`;
    };

    const treeText = async () => {
        const lines = [];
        const walk = (nodes, depth) => {
            for (const node of [...nodes].sort((a, b) => a.name.localeCompare(b.name))) {
                const indent = "  ".repeat(depth);
                if (node.type === "folder") {
                    lines.push(`${indent}${node.name}/`);
                    walk(node.children, depth + 1);
                } else {
                    lines.push(`${indent}${node.name}`);
                }
            }
        };

        if (index.root) walk(index.root.children, 0);
        else walk(index.order.filter((node) => !node.parentId), 0);

        return lines.length ? lines.join("\n") : "(the workspace is empty)";
    };

    return {
        list,
        read,
        createFile,
        updateFile,
        deletePath,
        createFolder,
        treeText,
        rootName: index.root?.name || projectName || "workspace",
    };
};

export const runTool = async (workspace, name, args = {}) => {
    switch (name) {
        case "list_files":
            return workspace.list();
        case "read_file":
            return workspace.read(args.path);
        case "create_file":
            return workspace.createFile(args.path, args.content);
        case "update_file":
            return workspace.updateFile(args.path, args.content);
        case "delete_file":
            return workspace.deletePath(args.path);
        case "create_folder":
            return workspace.createFolder(args.path);
        default:
            throw new Error(`Unknown tool: ${name}`);
    }
};
