/**
 * OpenCode ACP Backend - OpenCode CLI agent via ACP
 *
 * This module provides a factory function for creating an OpenCode backend
 * that communicates using the Agent Client Protocol (ACP).
 *
 * OpenCode is an open source AI coding agent that supports ACP mode
 * via the 'opencode acp' command.
 *
 * NOTE: This is a thin wrapper that respects OpenCode's own configuration.
 * It does NOT override OpenCode's local settings (API key, model, etc.).
 */

import { AcpBackend, type AcpBackendOptions, type AcpPermissionHandler } from '../acp/AcpBackend';
import type { AgentBackend, McpServerConfig, AgentFactoryOptions } from '../core';
import { agentRegistry } from '../core';

/**
 * Options for creating an OpenCode ACP backend
 */
export interface OpenCodeBackendOptions extends AgentFactoryOptions {
  /** MCP servers to make available to the agent */
  mcpServers?: Record<string, McpServerConfig>;

  /** Optional permission handler for tool approval */
  permissionHandler?: AcpPermissionHandler;
}

/**
 * Result of creating an OpenCode backend
 */
export interface OpenCodeBackendResult {
  /** The created AgentBackend instance */
  backend: AgentBackend;
}

/**
 * Create an OpenCode backend using ACP (official SDK).
 *
 * OpenCode must be installed and available in PATH.
 * Uses 'opencode acp' command to enable ACP mode.
 *
 * NOTE: This wrapper respects OpenCode's own configuration.
 * OpenCode's local settings (API key, model, etc.) are NOT overridden.
 *
 * @param options - Configuration options
 * @returns OpenCodeBackendResult with backend
 */
export function createOpenCodeBackend(options: OpenCodeBackendOptions): OpenCodeBackendResult {
  const opencodeCommand = 'opencode';

  const opencodeArgs = ['acp', '--cwd', options.cwd];

  const backendOptions: AcpBackendOptions = {
    agentName: 'opencode',
    cwd: options.cwd,
    command: opencodeCommand,
    args: opencodeArgs,
    env: {
      ...options.env,
      // Suppress debug output from OpenCode CLI to avoid stdout pollution
      NODE_ENV: 'production',
      DEBUG: '',
    },
    mcpServers: options.mcpServers,
    permissionHandler: options.permissionHandler,
    transportHandler: undefined,
  };

  return {
    backend: new AcpBackend(backendOptions),
  };
}
