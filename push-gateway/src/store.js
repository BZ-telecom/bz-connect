// Registre des appareils par compte (extension@domaine), persisté dans un fichier JSON.
import fs from "node:fs";
import path from "node:path";

const MAX_DEVICES_PER_ACCOUNT = 10;

export function createStore(file) {
  /** @type {Record<string, {platform: "ios"|"android", token: string, updatedAt: number}[]>} */
  let data = {};
  if (file && fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      data = {};
    }
  }
  let timer;
  const save = () => {
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
      fs.renameSync(tmp, file);
    }, 200);
  };

  return {
    list: (account) => [...(data[account] ?? [])],
    upsert(account, device) {
      // Un jeton ne peut appartenir qu'à un seul compte (appareil reconfiguré)
      for (const k of Object.keys(data)) data[k] = data[k].filter((d) => d.token !== device.token);
      const list = data[account] ?? [];
      list.unshift({ ...device, updatedAt: Date.now() });
      data[account] = list.slice(0, MAX_DEVICES_PER_ACCOUNT);
      save();
    },
    remove(token) {
      for (const k of Object.keys(data)) {
        data[k] = data[k].filter((d) => d.token !== token);
        if (!data[k].length) delete data[k];
      }
      save();
    },
    flush() {
      clearTimeout(timer);
      if (!file) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 1), { mode: 0o600 });
    },
  };
}
