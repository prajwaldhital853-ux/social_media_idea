const ig = require('C:/Users/Dell/AppData/Roaming/npm/node_modules/eas-cli/node_modules/ignore');
const path = require('path');
const fs = require('fs');
const rules = fs.readFileSync(path.join(__dirname, 'rulesB.txt'), 'utf8');
const i = ig().add('.git\nnode_modules\n').add(rules);
const paths = [
  'native',
  path.join('native', 'package.json'),
  path.join('native', 'google-services.json'),
  path.join('native', 'app', '_layout.tsx'),
  path.join('native', '.expo', 'prebuild.json'),
  path.join('native', 'node_modules', 'expo', 'package.json'),
  path.join('native', 'android', 'app'),
  'backend',
  path.join('backend', 'manage.py'),
  'package.json',
  'h4.html',
];
for (const p of paths) {
  console.log(i.ignores(p) ? 'IGNORED' : 'kept   ', p);
}
