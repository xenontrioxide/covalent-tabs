// Runs inside VS Code's Extension Development Host.
const assert = require('node:assert/strict');
const vscode = require('vscode');

exports.run = async function () {
  const extension = vscode.extensions.getExtension('local.covalent-tabs');
  assert.ok(extension);
  await vscode.commands.executeCommand('covalentTabs.open.focus');
  assert.ok(extension.isActive);
  await vscode.commands.executeCommand('covalentTabs.refresh');
  console.log('PASS Covalent Tabs view activation and refresh');
};
