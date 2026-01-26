#!/usr/bin/env node

/**
 * Simple test script to verify opencode integration
 */

const { createOpenCodeBackend } = require('./dist/agent/factories/opencode.js');

async function testOpenCode() {
  console.log('Testing OpenCode backend...');

  try {
    const { backend, model } = createOpenCodeBackend({
      cwd: process.cwd(),
      apiKey: process.env.OPENCODE_API_KEY,
      model: process.env.OPENCODE_MODEL,
      mcpServers: {},
      permissionHandler: undefined,
    });

    console.log(`OpenCode backend created with model: ${model}`);

    await backend.startSession('Test prompt: Hello from OpenCode!');
    console.log('Session started successfully');

    await new Promise(resolve => setTimeout(resolve, 2000));
    await backend.dispose();

    console.log('OpenCode test completed successfully');
  } catch (error) {
    console.error('Error testing OpenCode:', error);
    process.exit(1);
  }
}

testOpenCode();
