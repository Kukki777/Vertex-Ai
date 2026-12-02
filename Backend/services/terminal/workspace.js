import fs from "fs/promises";
import os from "os";
import path from "path";
import File from "../file/models/file.model.js";

const toPlain = (document) =>
    typeof document.toObject === "function" ? document.toObject() : document;

const indexFiles = (files) => {
    const byId = new Map();

    for (const document of files) {
        const node = { ...toPlain(document), children: [] };
        byId.set(String(node._id), node);
    }

    for (const node of byId.values()) {
        if (node.parentId && byId.has(String(node.parentId))) {
            byId.get(String(node.parentId)).children.push(node);
        }
    }

    const root = [...byId.values()].find((node) => !node.parentId) || null;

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

    const entries = new Map();
    for (const node of byId.values()) {
        if (root && String(node._id) === String(root._id)) continue;
        entries.set(pathOf(node), node);
    }

    return { root, entries };
};

const safeJoin = (base, relativePath) => {
    const target = path.resolve(base, relativePath);
    const normalizedBase = path.resolve(base);

    if (target !== normalizedBase && !target.startsWith(`${normalizedBase}${path.sep}`)) {
        throw new Error("Invalid workspace path");
    }

    return target;
};

export const workspaceDir = (projectId) =>
    path.join(os.tmpdir(), "vertex-ai-terminal", String(projectId));

/**
 * Mirrors the Mongo file tree into a temp folder so shell commands can
 * actually work on the project files.
 */
export const materializeWorkspace = async ({ projectId, ownerId }) => {
    const directory = workspaceDir(projectId);
    await fs.rm(directory, { recursive: true, force: true });
    await fs.mkdir(directory, { recursive: true });

    const files = await File.find({
        projectId,
        owner: ownerId,
        isDeleted: false,
    });

    const { entries } = indexFiles(files);

    for (const [relativePath, node] of entries) {
        const target = safeJoin(directory, relativePath);

        if (node.type === "folder") {
            await fs.mkdir(target, { recursive: true });
            continue;
        }

        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, String(node.content || ""), "utf8");
    }

    return directory;
};
