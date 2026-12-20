/* Local diagnostic helper for the VecoZip terminal backend.
   Run with:
     electron .\scripts\electron-pty-check.js
   Optional:
     set VECOZIP_PTY_BACKEND=conpty
     set VECOZIP_PTY_BACKEND=winpty
*/

const { app } = require('electron');

app.whenReady().then(() => {
  try {
    require('@homebridge/node-pty-prebuilt-multiarch');
    console.log('electron', process.versions.electron, 'node', process.versions.node, 'abi', process.versions.modules);
    const requestedBackend = String(process.env.VECOZIP_PTY_BACKEND || 'winpty').toLowerCase();
    runCheck(requestedBackend === 'conpty');
  } catch (error) {
    console.error('CHECK_FAILED');
    console.error(error && error.stack ? error.stack : error);
    app.exit(1);
  }
});

function runCheck(useConpty) {
  const pty = require('@homebridge/node-pty-prebuilt-multiarch');
  console.log('backend', useConpty ? 'conpty' : 'winpty');

  try {
    const proc = pty.spawn('powershell.exe', [], {
      name: 'xterm-color',
      cols: 80,
      rows: 24,
      cwd: process.cwd(),
      env: process.env,
      useConpty
    });

    let finished = false;

    proc.onData((data) => {
      if (finished) {
        return;
      }

      finished = true;
      console.log('DATA', JSON.stringify(data.slice(0, 200)));

      try {
        proc.kill();
      } catch (error) {
        console.error('kill error', error && error.message ? error.message : error);
      }

      setTimeout(() => app.exit(0), 100);
    });

    proc.onExit((info) => {
      console.log('EXIT', JSON.stringify(info));
      if (!finished) {
        app.exit(0);
      }
    });

    setTimeout(() => {
      console.log('TIMEOUT');
      try {
        proc.kill();
      } catch (error) {
        console.error('kill error', error && error.message ? error.message : error);
      }
      app.exit(0);
    }, 3000);
  } catch (error) {
    console.error('CHECK_FAILED');
    console.error(error && error.stack ? error.stack : error);
    app.exit(1);
  }
}
