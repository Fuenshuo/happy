/**
 * OpenCode CLI Entry Point
 *
 * Runs OpenCode with remote control from iOS app via ACP backend.
 *
 * Architecture:
 * 1. Spawn OpenCode ACP process via AcpBackend
 * 2. Listen to AgentMessage events from backend
 * 3. Forward messages to mobile app via Happy session
 * 4. Handle user messages from mobile app
 */

import { join } from 'node:path';
import { ApiClient } from '@/api/api';
import { logger } from '@/ui/logger';
import { readSettings, readCredentials } from '@/persistence';
import { createSessionMetadata } from '@/utils/createSessionMetadata';
import { initialMachineMetadata } from '@/daemon/run';
import { startHappyServer } from '@/claude/utils/startHappyServer';
import { notifyDaemonSessionStarted } from '@/daemon/controlClient';
import { AcpBackend } from '@/agent/acp/AcpBackend';
import { randomUUID } from 'node:crypto';
import type { AgentMessage } from '@/agent/core';
import type { ACPMessageData } from '@/api/apiSession';
import { projectPath } from '@/projectPath';
import { MessageQueue2 } from '@/utils/MessageQueue2';

function transformAgentMessageToACP(msg: AgentMessage): ACPMessageData {
  switch (msg.type) {
    case 'model-output':
      return {
        type: 'message',
        message: msg.textDelta ?? msg.fullText ?? ''
      };
    case 'status':
      return {
        type: 'reasoning',
        message: `[Status: ${msg.status}${msg.detail ? ` - ${msg.detail}` : ''}]`
      };
    case 'tool-call':
      return {
        type: 'tool-call',
        callId: msg.callId,
        name: msg.toolName,
        input: msg.args,
        id: randomUUID()
      };
    case 'tool-result':
      return {
        type: 'tool-result',
        callId: msg.callId,
        output: msg.result,
        id: randomUUID(),
        isError: undefined
      };
    case 'permission-request':
      return {
        type: 'permission-request',
        permissionId: msg.id,
        toolName: msg.reason,
        description: msg.payload?.toString() ?? '',
        options: undefined
      };
    case 'event':
      if (msg.name === 'thinking') {
        return {
          type: 'thinking',
          text: typeof msg.payload === 'string' ? msg.payload : JSON.stringify(msg.payload)
        };
      }
      return {
        type: 'message',
        message: `[Event: ${msg.name}]`
      };
    case 'token-count':
      return {
        type: 'token_count',
        input_tokens: msg.inputTokens,
        output_tokens: msg.outputTokens,
        cache_creation_input_tokens: msg.cacheCreationInputTokens,
        cache_read_input_tokens: msg.cacheReadInputTokens
      };
    default:
      return {
        type: 'message',
        message: `[Unknown message type: ${msg.type}]`
      };
  }
}

export async function runOpenCode(): Promise<void> {
  logger.debug(`[OPENCODE] ===== OPENCODE MODE STARTING =====`);

  console.log('🚀 Starting OpenCode (ACP mode)...');
  console.log('📝 Your local OpenCode configuration will be used');
  console.log('💡 Tip: Configure OpenCode settings via "opencode config" or env vars');

  const credentials = await readCredentials();
  if (!credentials) {
    throw new Error('Not authenticated. Run "happy auth login" first.');
  }

  const settings = await readSettings();
  if (!settings.machineId) {
    throw new Error('Machine ID not found. Run "happy auth login" first.');
  }

  const api = await ApiClient.create(credentials);

  logger.debug('[OPENCODE] Creating session on Happy server...');
  console.log('💬 Registering OpenCode session with Happy server...');
  console.log('   Using "claude" flavor for iOS app compatibility');

  const { state, metadata } = createSessionMetadata({
    flavor: 'claude',
    machineId: settings.machineId,
  });

  const response = await api.getOrCreateSession({
    tag: 'opencode',
    metadata,
    state,
  });

  if (!response) {
    throw new Error('Failed to create session');
  }

  logger.debug(`[OPENCODE] Session created: ${response.id}`);

  try {
    const result = await notifyDaemonSessionStarted(response.id, metadata);
    if (result.error) {
      logger.debug(`[OPENCODE] Failed to report to daemon:`, result.error);
    } else {
      logger.debug(`[OPENCODE] Reported session ${response.id} to daemon`);
    }
  } catch (error) {
    logger.debug('[OPENCODE] Failed to report to daemon:', error);
  }

  const session = api.sessionSyncClient(response);
  const happyServer = await startHappyServer(session);
  logger.debug(`[OPENCODE] Happy MCP server started at ${happyServer.url}`);

  const bridgeCommand = join(projectPath(), 'bin', 'happy-mcp.mjs');
  const mcpServers = {
    happy: {
      command: bridgeCommand,
      args: ['--url', happyServer.url]
    }
  };

  console.log(`✅ Session registered with Happy: ${response.id}`);
  console.log('');
  console.log('💬 OpenCode is running. Remote messages from iOS app will be displayed below.');
  console.log('');

  const messageQueue = new MessageQueue2<string>((msg) => msg);

  const backend = new AcpBackend({
    agentName: 'opencode',
    cwd: process.cwd(),
    command: 'opencode',
    args: ['acp', '--cwd', process.cwd()],
    env: {
      NODE_ENV: process.env.NODE_ENV || 'development',
      DEBUG: process.env.DEBUG || '',
    },
    mcpServers,
    permissionHandler: undefined,
  });

  let opencodeSessionId: string | null = null;
  let shouldExit = false;
  let abortController = new AbortController();

  /**
   * Emit ready event only when agent is truly ready to process messages
   * Follows pattern from Claude/Gemini/Codex implementations
   */
  const emitReadyIfIdle = (): boolean => {
    if (shouldExit) {
      return false;
    }

    // Don't send ready if message queue has pending items
    // This ensures all pending messages are processed first
    if (messageQueue.size() > 0) {
      return false;
    }

    // Send ready event
  emitReadyIfIdle();
    return true;
  };

  backend.onMessage((msg: AgentMessage) => {
    logger.debug(`[OPENCODE] AgentMessage received: ${msg.type}`);
    // Transform AgentMessage to ACPMessageData format for mobile app
    const acpData = transformAgentMessageToACP(msg);
    session.sendAgentMessage('opencode', acpData);
  });

  // Start heartbeat after a small delay to ensure startup completes
  setTimeout(() => {
    startHeartbeat();
  }, 1000);

  session.onUserMessage((message) => {
    logger.debug(`[OPENCODE] User message received from mobile: ${message.content.text.substring(0, 100)}...`);
    messageQueue.push(message.content.text, message.content.text);
  });

  session.rpcHandlerManager.registerHandler('abort', async () => {
    logger.debug('[OPENCODE] Abort requested');
    await handleAbort();
  });

  async function handleAbort() {
    logger.debug('[OPENCODE] Abort requested - stopping current task');
    try {
      abortController.abort();
      messageQueue.reset();
      if (backend && opencodeSessionId) {
        await backend.cancel(opencodeSessionId);
      }
      logger.debug('[OPENCODE] Abort completed');
    } catch (error) {
      logger.debug('[OPENCODE] Error during abort:', error);
    } finally {
      abortController = new AbortController();
    }
  }

  const cleanup = async () => {
    logger.debug('[OPENCODE] Cleanup starting...');

    shouldExit = true;
    stopHeartbeat();

    try {
      session.updateMetadata((currentMetadata) => ({
        ...currentMetadata,
        lifecycleState: 'archived',
        lifecycleStateSince: Date.now(),
        archivedBy: 'cli',
        archiveReason: 'User terminated',
      }));
    } catch (error) {
      logger.debug('[OPENCODE] Error updating metadata:', error);
    }

    await backend.dispose();
    happyServer.stop();
    await session.flush();
    await session.close();

    logger.debug('[OPENCODE] Cleanup complete');
    process.exit(0);
  };

  try {
    const result = await backend.startSession();
    opencodeSessionId = result.sessionId;
    logger.debug(`[OPENCODE] OpenCode session started: ${opencodeSessionId}`);
  } catch (error) {
    logger.debug('[OPENCODE] Failed to start OpenCode session:', error);
    console.error(`Error starting OpenCode: ${error instanceof Error ? error.message : String(error)}`);
    cleanup();
    return;
  }

  process.on('SIGTERM', () => cleanup());
  process.on('SIGINT', () => cleanup());

  process.on('uncaughtException', (error) => {
    logger.debug('[OPENCODE] Uncaught exception:', error);
    cleanup();
  });

  process.on('unhandledRejection', (reason) => {
    logger.debug('[OPENCODE] Unhandled rejection:', reason);
    cleanup();
  });

  emitReadyIfIdle();

  const HEARTBEAT_INTERVAL_MS = 30_000;
  const STARTUP_DELAY_MS = 1000;

  let heartbeatInterval: NodeJS.Timeout | null = null;

  function startHeartbeat(): void {
    logger.debug('[OPENCODE] Starting heartbeat (30s interval)');

    heartbeatInterval = setInterval(() => {
      if (messageQueue.size() === 0 && !shouldExit) {
        session.sendSessionEvent({
          type: 'agent-heartbeat',
          timestamp: Date.now(),
        });
        logger.debug('[OPENCODE] Heartbeat sent');
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  function stopHeartbeat(): void {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
      logger.debug('[OPENCODE] Heartbeat stopped');
    }
  }

  setInterval(() => {
    session.keepAlive(false, 'remote');
  }, 2000);

  logger.debug('[OPENCODE] Starting main message processing loop...');

  while (!shouldExit) {
    try {
      logger.debug('[OPENCODE] Main loop: waiting for messages from queue...');
      const waitSignal = abortController.signal;
      const batch = await messageQueue.waitForMessagesAndGetAsString(waitSignal);

      if (!batch) {
        if (waitSignal.aborted && !shouldExit) {
          logger.debug('[OPENCODE] Main loop: wait aborted, continuing...');
          continue;
        }
        logger.debug('[OPENCODE] Main loop: no batch received, breaking...');
        break;
      }

      if (!opencodeSessionId) {
        logger.warn('[OPENCODE] Session not started yet, cannot send prompt');
        continue;
      }

      logger.debug(`[OPENCODE] Main loop: sending message to OpenCode (length: ${batch.message.length})`);
      console.log(`\n[User]: ${batch.message.substring(0, 100)}${batch.message.length > 100 ? '...' : ''}`);

      await backend.sendPrompt(opencodeSessionId, batch.message);
      logger.debug('[OPENCODE] Message sent to OpenCode');

      if (backend.waitForResponseComplete) {
        await backend.waitForResponseComplete(120000);
        logger.debug('[OPENCODE] Response complete');
      }

    } catch (error) {
      logger.debug('[OPENCODE] Error in main loop:', error);

      const isAbortError = error instanceof Error && error.name === 'AbortError';
      if (isAbortError) {
        console.log('[OPENCODE] Aborted by user');
        continue;
      }

      console.error(`[OPENCODE] Error processing message: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  logger.debug('[OPENCODE] Main loop exited');
}
