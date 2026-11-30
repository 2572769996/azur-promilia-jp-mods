'use strict';
// Mob rendering distance mod: how far away the game loads monsters and Kibo.
//
// The game's config table ("game": title, type, value) has one row per graphics quality,
// BIG_WORLD_AOI2D_<LOW|MIDDLE|HIGH|BEST>_PC on foot and ..._PCFly while flying. Each value is a
// list of 15 distances, one per kind of world object, -1 for none ("56|56|...|-1|80|...").
// This mod rewrites those value strings in the string pool: every distance (on foot and flying)
// gets +N. The table itself is never changed. A value string that the game also uses somewhere
// else is left alone, since changing it would change that place too.
// Map marker detection has its own range, which these distances do not change. (Raising the
// on-foot distances to the flying ones did nothing visible in-game, so that option was removed.)
// The distance rows were found through Lani27's English patcher (its Mob Rendering Distance mod).
const tables = require('../../core/formats/table-data');

const MAX_INCREASE = 250; // matches the slider in mod.json
const ROW = /^BIG_WORLD_AOI2D_(LOW|MIDDLE|HIGH|BEST)_PC(Fly)?$/;

function plan(settings) {
  const n = Math.round(Number(settings.increase));
  return { increase: Number.isFinite(n) ? Math.min(MAX_INCREASE, Math.max(0, n)) : 0 };
}

/** On while the distance is raised. */
const active = ({ settings }) => plan(settings).increase > 0;

function prepare({ settings }) {
  const { increase } = plan(settings);
  return { fingerprint: increase ? `aoi2d-pc:+${increase}` : null };
}

function parseList(text) {
  const list = String(text).split('|').map(Number);
  return list.length > 1 && list.every(Number.isInteger) ? list : null;
}

function edits({ settings, game, log }) {
  const { increase } = plan(settings);
  if (!increase) return {};
  return {
    'string-pool': (pool) => {
      const buf = game.tables();
      const offset = tables.parseIndex(buf)['']['game'];
      if (offset === undefined) throw new Error('The game config table was not found.');
      const table = tables.stringTable(buf, offset);
      const [titleCol, valueCol] = ['title', 'value'].map((n) => table.names.indexOf(n));
      if (titleCol < 0 || valueCol < 0) throw new Error('Unexpected game config table columns.');

      // quality -> { ground, fly }: { id, at } of the value string ID in the table
      const found = {};
      for (const row of table.rows) {
        const m = ROW.exec(pool.text(row.ids[titleCol]) || '');
        if (!m) continue;
        (found[m[1]] = found[m[1]] || {})[m[2] ? 'fly' : 'ground'] = { id: row.ids[valueCol], at: row.at + 4 * valueCol };
      }
      const ours = new Set();
      for (const q of Object.values(found)) for (const r of Object.values(q)) ours.add(r.at);
      const usedElsewhere = (id) => {
        const pattern = Buffer.alloc(4);
        pattern.writeUInt32LE(id);
        for (let at = buf.indexOf(pattern); at >= 0; at = buf.indexOf(pattern, at + 1)) if (!ours.has(at)) return true;
        return false;
      };

      const results = new Map(); // value string ID -> new text
      const skipped = [];
      const put = (id, list, what) => {
        const text = list.join('|');
        if (results.has(id) && results.get(id) !== text) return skipped.push(`${what} (shares its value with another row)`);
        results.set(id, text);
      };
      const add = (v) => (v > 0 ? v + increase : v);
      for (const [quality, q] of Object.entries(found)) {
        for (const [side, what] of [['ground', 'on foot'], ['fly', 'flying']]) {
          if (!q[side]) continue;
          const list = parseList(pool.text(q[side].id));
          if (!list) skipped.push(`${quality} ${what} (not a list)`);
          else if (usedElsewhere(q[side].id)) skipped.push(`${quality} ${what} (value used elsewhere)`);
          else put(q[side].id, list.map(add), `${quality} ${what}`);
        }
      }
      if (!Object.keys(found).length) log('Mob rendering distance: the distance rows were not found in this game build; nothing changed.');
      for (const s of skipped) log(`Mob rendering distance: left ${s} unchanged.`);
      for (const [id, text] of results) pool.set(id, text);
      return { increase, changed: results.size, skipped };
    },
  };
}

function summary({ settings }) {
  const { increase } = plan(settings);
  return increase ? `Monsters and Kibo load ${increase} m farther away.` : "The game's original distances.";
}
/** A few words for its collapsed section. */
const brief = ({ settings }) => {
  const { increase } = plan(settings);
  return increase ? `+${increase} m` : '';
};
const badge = ({ settings }) => {
  const { increase } = plan(settings);
  return increase ? `Mob distance +${increase}` : '';
};

module.exports = { active, prepare, edits, summary, brief, badge };
