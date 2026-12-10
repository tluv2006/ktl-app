// Small JSON-file stores (the homelab has a handful of users; no database needed).
const fs = require('fs');
const path = require('path');

class JsonStore {
  constructor(file, empty) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.data = empty; }
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
module.exports = { JsonStore };
