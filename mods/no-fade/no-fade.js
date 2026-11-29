'use strict';
// The world's camera-fade start angle is below the reachable camera pitch.
// The original prefab is rebuilt/restored by the core; no graphics DLL is used.
const START_ANGLE = -91;

function prepare({ settings }) {
  return { fingerprint: settings.enabled === true ? `world-camera-fade:${START_ANGLE}:1` : null };
}

function edits({ settings }) {
  if (settings.enabled !== true) return {};
  return {
    'camera-fade-config': (editor) => {
      const before = editor.startAngle;
      editor.setStartAngle(START_ANGLE);
      return { before, startAngle: START_ANGLE };
    },
  };
}

const summary = ({ settings }) => settings.enabled === true ? 'World-camera character fade disabled.' : 'Original camera fade.';
const badge = ({ settings }) => settings.enabled === true ? 'No camera fade' : '';

module.exports = { prepare, edits, summary, badge };
