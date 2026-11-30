'use strict';
// Mob rendering distance mod: how far away the game shows monsters and Kibo.
//
// The game's config table ("game": title, type, value) has one row per graphics quality,
// BIG_WORLD_AOI2D_<LOW|MIDDLE|HIGH|BEST>_PC on foot and ..._PCFly while flying. Each value is a
// list of 15 distances, one per kind of world object, -1 for none ("56|56|...|-1|80|...").
// Some flying distances are longer than on foot (70 vs 56 on Best), so a few Kibo are only seen
// while flying. This mod rewrites those value strings in the string pool:
//   matchFlying   on foot, each distance is at least the flying one
//   increase      every distance (on foot and flying) gets +N
// The table itself is never changed. A value string that the game also uses somewhere else is
// left alone, since changing it would change that place too.
// Map markers (eggs, chests, rare Kibo) show while their object is loaded, so they follow these
// distances too; the spawners' own aoiRange (20 m for eggs) does not limit them.
// The distance rows were found through Lani27's English patcher (its Mob Rendering Distance mod).
const tables = require('../../core/formats/table-data');

const MAX_INCREASE = 250; // matches the slider in mod.json
const ROW = /^BIG_WORLD_AOI2D_(LOW|MIDDLE|HIGH|BEST)_PC(Fly)?$/;

function plan(settings) {
  const n = Math.round(Number(settings.increase));
  const increase = Number.isFinite(n) ? Math.min(MAX_INCREASE, Math.max(0, n)) : 0;
  return { increase, matchFlying: settings.matchFlying === true };
}

/** On while the distance is raised or on-foot distances match flying. */
function active({ settings }) {
  const { increase, matchFlying } = plan(settings);
  return increase > 0 || matchFlying;
}

function prepare({ settings }) {
  const { increase, matchFlying } = plan(settings);
  return { fingerprint: increase || matchFlying ? `aoi2d-pc:+${increase}${matchFlying ? ':match-flying' : ''}` : null };
}

function parseList(text) {
  const list = String(text).split('|').map(Number);
  return list.length > 1 && list.every(Number.isInteger) ? list : null;
}

function edits({ settings, game, log }) {
  const { increase, matchFlying } = plan(settings);
  if (!increase && !matchFlying) return {};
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
      for (const [quality, q] of Object.entries(found)) {
        const ground = q.ground && parseList(pool.text(q.ground.id));
        const fly = q.fly && parseList(pool.text(q.fly.id));
        if (q.ground && !ground) skipped.push(`${quality} on foot (not a list)`);
        if (q.fly && !fly) skipped.push(`${quality} flying (not a list)`);
        const add = (v) => (v > 0 ? v + increase : v);
        if (ground) {
          const out = ground.map((v, i) => (matchFlying && fly && fly.length === ground.length && v >= 0 && fly[i] > v ? fly[i] : v)).map(add);
          if (usedElsewhere(q.ground.id)) skipped.push(`${quality} on foot (value used elsewhere)`);
          else put(q.ground.id, out, `${quality} on foot`);
        }
        if (fly && increase) {
          if (usedElsewhere(q.fly.id)) skipped.push(`${quality} flying (value used elsewhere)`);
          else put(q.fly.id, fly.map(add), `${quality} flying`);
        }
      }
      if (!Object.keys(found).length) log('Mob rendering distance: the distance rows were not found in this game build; nothing changed.');
      for (const s of skipped) log(`Mob rendering distance: left ${s} unchanged.`);
      for (const [id, text] of results) pool.set(id, text);
      return { increase, matchFlying, changed: results.size, skipped };
    },
  };
}

function summary({ settings }) {
  const { increase, matchFlying } = plan(settings);
  if (!increase && !matchFlying) return 'The game\'s original distances.';
  return [increase ? `Monsters, Kibo and their markers show up ${increase} m farther away.` : '', matchFlying ? 'On foot you see as far as when flying.' : ''].filter(Boolean).join(' ');
}
/** A few words for its collapsed section. */
const brief = ({ settings }) => {
  const { increase, matchFlying } = plan(settings);
  return [increase ? `+${increase} m` : '', matchFlying ? 'flying range on foot' : ''].filter(Boolean).join(', ');
};
const badge = ({ settings }) => {
  const { increase, matchFlying } = plan(settings);
  return increase || matchFlying ? `Mob distance${increase ? ` +${increase}` : ''}` : '';
};

module.exports = { active, prepare, edits, summary, brief, badge };
