# VecoZip

**A lightweight desktop code editor with a built-in, fully local AI coding assistant.**

VecoZip is an Electron-based code editor with a file explorer, tabbed editor, integrated terminal, and an AI panel powered by [Ollama](https://ollama.com). The AI runs on your own machine, so there are no API keys, no sign-ups, and your code never leaves your laptop.

## Features

### Editor
- Tabbed editing with a line-number gutter, current-line highlight, and a Ln/Col status bar
- Custom syntax highlighting for HTML, CSS, and JavaScript
- Import any project folder and work on it directly on disk
- File explorer with create, rename, and delete for files and folders, plus a right-click context menu
- Open-editors list, file search, and resizable sidebar and panels

### Integrated terminal
- Real shell sessions powered by `xterm.js` and `node-pty`
- Multiple terminal tabs, toggled with `Ctrl + \``

### AI assistant (local, via Ollama)
- Chat panel with streaming responses, a stop button, and a model selector
- Default model: `qwen2.5-coder:7b` (any Ollama model can be chosen)
- **Agent mode:** the AI can use tools to work on your project
  - read, write, create, rename, and delete files and folders
  - run shell commands (`npm install`, `git status`, tests, etc.)
  - search the web via DuckDuckGo for current information
- Destructive actions (deleting files, risky commands) ask for your confirmation first
- **Codebase indexing:** after importing a project, the AI summarizes each file once, so it gets a quick overview of the whole codebase
- Read-aloud (text-to-speech) for AI replies, with voice selection

### Packaging
- Windows installer (NSIS) and portable `.exe` via `electron-builder`

## Getting started

### Requirements
- [Node.js](https://nodejs.org) (LTS)
- [Ollama](https://ollama.com) (only needed for the AI assistant)

### Run from source

```bash
git clone https://github.com/bhosale-prathmesh/vecozip.git
cd vecozip
npm install
npm start
```

### Set up the AI assistant

```bash
ollama pull qwen2.5-coder:7b
ollama serve
```

Then open the robot icon in the left activity bar and start chatting. VecoZip connects to Ollama at `http://localhost:11434`.

### Build the Windows app

```bash
npm run build:installer   # setup .exe
npm run build:portable    # portable .exe
```

The output goes to the `dist/` folder.

## Project structure

```
vecozip/
├── electron/          # Main process: window, terminal (PTY), filesystem, AI (Ollama) IPC
│   ├── main.js
│   ├── preload.js
│   └── ipc/
├── js/                # Renderer: editor, explorer, tabs, AI panel, terminal UI
│   ├── core/
│   ├── features/
│   └── ui/
├── css/               # Styles
├── scripts/           # Helper scripts
├── services/          # Service modules
└── index.html
```

## Tech stack

Electron, xterm.js, node-pty, Ollama (local LLM), vanilla JavaScript (ES modules), HTML, and CSS.

## License

MIT
