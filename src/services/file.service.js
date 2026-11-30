import { api } from '@/utils/api';

export default {
  /**
   * Fetch file tree structure for a workspace
   */
  async fetchFileTree(workspaceId, path = '/') {
    return api.get(`/workspaces/${workspaceId}/files?path=${encodeURIComponent(path)}`);
  },

  /**
   * Search files and folders
   */
  async searchFiles(workspaceId, query, filters = {}) {
    const params = new URLSearchParams();
    if (query) {
      params.append('query', query);
    }
    for (const [key, values] of Object.entries(filters)) {
      values.forEach((value) => params.append('filter', `${key}:${value}`));
    }
    return api.get(`/workspaces/${workspaceId}/search?${params}`);
  },

  /**
   * Create new file or folder
   */
  async createFile(workspaceId, path, name, type) {
    return api.post(`/workspaces/${workspaceId}/files`, {
      path,
      name,
      type,
    });
  },

  /**
   * Rename file (files only, not folders)
   */
  async renameFile(workspaceId, filePath, newName) {
    return api.patch(`/workspaces/${workspaceId}/files/${encodeURIComponent(filePath)}`, {
      target: newName,
      operation: 'rename',
    });
  },

  /**
   * Delete file or folder
   */
  async deleteFile(workspaceId, filePath) {
    return api.delete(`/workspaces/${workspaceId}/files/${encodeURIComponent(filePath)}`);
  },

  /**
   * Load the file content of a file
   */
  async loadFileContext(workspaceId, filePath) {
    return api.get(`/workspaces/${workspaceId}/context/${encodeURIComponent(filePath)}`);
  },

  /**
   * Load the files that use a file whose context has `tracks_usage`
   */
  async loadFileUsage(workspaceId, filePath) {
    return api.get(`/workspaces/${workspaceId}/usage/${encodeURIComponent(filePath)}`);
  },

  /**
   * Load the file content of a file
   */
  async loadFile(workspaceId, filePath) {
    // Always asked, not taken from the HTTP cache: a save elsewhere would otherwise not show
    return api.getBlob(`/workspaces/${workspaceId}/files/${encodeURIComponent(filePath)}`, {
      cache: 'no-cache',
    });
  },

  /**
   * Save file content
   */
  async saveFile(workspaceId, filePath, content) {
    // A file (upload) is sent with its own type instead of the JSON default
    const options =
      content instanceof Blob
        ? { headers: { 'Content-Type': content.type || 'application/octet-stream' } }
        : {};
    return api.putRaw(
      `/workspaces/${workspaceId}/files/${encodeURIComponent(filePath)}`,
      content,
      options,
    );
  },

  /**
   * Revert file to last saved state (files only, not folders)
   */
  async revertFile(workspaceId, filePath) {
    return api.patch(`/workspaces/${workspaceId}/files/${encodeURIComponent(filePath)}`, {
      operation: 'revert',
    });
  },

  /**
   * The form of an action of the workspace type: `{ schema, ui_schema }`, e.g. with options from the workspace
   */
  async fetchActionForm(workspaceId, action) {
    return api.get(`/workspaces/${workspaceId}/actions/${encodeURIComponent(action)}`);
  },

  /**
   * Run an action of the workspace type that creates a file or folder, e.g. a new PFS
   */
  async runAction(workspaceId, action, data) {
    return api.post(`/workspaces/${workspaceId}/actions/${encodeURIComponent(action)}`, data);
  },
};
