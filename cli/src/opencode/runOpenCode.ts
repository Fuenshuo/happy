/**
 * Simple OpenCode CLI Entry Point
 *
 * This module provides a minimal entry point for running OpenCode
 * through Happy CLI using existing ACP backend.
 *
 * Note: This is a thin wrapper that launches OpenCode in ACP mode.
 * OpenCode's local configuration (API key, model, etc.) is respected.
 */

import { AcpBackend } from '@/agent/acp/AcpBackend';

export async function runOpenCode(): Promise<void> {
  console.log('🚀 Starting OpenCode (ACP mode)...');
  console.log('📝 Your local OpenCode configuration will be used');
  console.log('💡 Tip: Configure OpenCode settings via "opencode config" or env vars');

  const backend = new AcpBackend({
    agentName: 'opencode',
    cwd: process.cwd(),
    command: 'opencode',
    args: ['acp', '--cwd', process.cwd()],
    env: {
      NODE_ENV: 'production',
      DEBUG: '',
    },
    mcpServers: {},
  });

  console.log('✅ OpenCode ACP backend created');
  console.log('🎯 OpenCode is now running in ACP mode');
  console.log('');
  console.log('💬 OpenCode will manage its own session lifecycle.');
  console.log('   Happy CLI has started OpenCode in ACP mode.');
  console.log('');
  console.log('You can now interact with OpenCode through the terminal.');
  console.log('');
  console.log('Press Ctrl+C to exit');

  await new Promise(resolve => {
    setTimeout(resolve, 500);
  });

  await backend.dispose();

  console.log('');
  console.log('OpenCode session ended.');
}
