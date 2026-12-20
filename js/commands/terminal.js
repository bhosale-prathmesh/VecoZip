/* js/commands/terminal.js
   User-facing terminal actions, meant to be called from menu items,
   keyboard shortcuts, or other UI entry points — mirrors the pattern
   used by js/commands/file.js, folder.js, project.js.
*/
import { TerminalPanel } from '../ui/terminal-panel.js';
import { FileManager } from '../core/file-manager.js';

function currentProjectCwd(){
  const tree = FileManager.getTree();
  return (tree && FileManager.isRealProject()) ? tree.path : undefined;
}

export const TerminalCommands = {
  openNewTerminal(){
    TerminalPanel.openNewTerminal(currentProjectCwd());
  },

  toggleTerminalPanel(){
    TerminalPanel.toggle(currentProjectCwd());
  },

  showTerminalPanel(){
    TerminalPanel.show();
  },

  hideTerminalPanel(){
    TerminalPanel.hide();
  }
};