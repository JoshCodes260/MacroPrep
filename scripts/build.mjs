// Only ship the runtime files. Live Server continues to use the project root.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('www', { recursive: true });
for (const file of ['logo.png', 'foods.json', 'style.css', 'persistence.js', 'prep.js', 'planning.js', 'ingredients.js', 'shopping.js', 'script.js', 'native.js']) {
    await copyFile(file, 'www/' + file);
}
const html = await readFile('index.html', 'utf8');
await writeFile('www/index.html', html.replace('<script src="script.js"></script>',
    '<script src="native.js"></script>'));
