export const fileContents = {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>HTML Tutorial Basics</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header>
    <h1>Welcome to HTML Basics</h1>
    <p>Learn the building blocks of the web.</p>
  </header>

  <main>
    <section id="intro">
      <h2>What is HTML?</h2>
      <p>HTML stands for HyperText Markup Language.</p>
    </section>

    <section id="elements">
      <h2>Common Elements</h2>
      <ul>
        <li>&lt;div&gt; - generic container</li>
        <li>&lt;p&gt; - paragraph</li>
        <li>&lt;a&gt; - link</li>
      </ul>
    </section>
  </main>

  <footer>
    <p>&copy; 2026 HTML Tutorial</p>
  </footer>

  <scr` + `ipt src="script.js"></scr` + `ipt>
</body>
</html>`,
    "style.css": `/* Basic reset */
* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  font-family: 'Segoe UI', sans-serif;
  background-color: #1e1e1e;
  color: #cccccc;
  line-height: 1.6;
}

header {
  padding: 40px 20px;
  text-align: center;
  background: #252526;
}

h1 {
  font-size: 2.2rem;
  margin-bottom: 10px;
}

main {
  max-width: 800px;
  margin: 0 auto;
  padding: 20px;
}

section {
  margin-bottom: 30px;
}

footer {
  text-align: center;
  padding: 20px;
  color: #969696;
}`,
    "script.js": `// Entry point for the tutorial app
document.addEventListener('DOMContentLoaded', () => {
  console.log('HTML Tutorial Basics loaded');

  const sections = document.querySelectorAll('section');

  sections.forEach((section, index) => {
    section.style.opacity = 0;
    setTimeout(() => {
      section.style.transition = 'opacity 0.4s ease';
      section.style.opacity = 1;
    }, index * 150);
  });

  function logVisit() {
    const now = new Date().toLocaleString();
    console.log('Page visited at: ' + now);
  }

  logVisit();
});`
  };
