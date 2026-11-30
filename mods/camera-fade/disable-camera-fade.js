'use strict';
// Camera fade mod: the world camera fades the player out when it looks up from below. That starts
// at the camera controller's void_start_angle (-38 in the game); -91 is below any pitch the camera
// can reach, so the fade never starts. Turned off, the core puts the original prefab back.
const START_ANGLE = -91;

function prepare({ settings }) {
  return { fingerprint: settings.enabled === true ? `world-camera-fade:${START_ANGLE}` : null };
}

function edits({ settings }) {
  if (settings.enabled !== true) return {};
  return {
    'camera-fade-config': (camera) => {
      const before = camera.startAngle;
      camera.setStartAngle(START_ANGLE);
      return { before, startAngle: START_ANGLE };
    },
  };
}

const summary = ({ settings }) => (settings.enabled === true ? 'The player stays visible when the camera looks up.' : 'The game\'s original camera fade.');
const badge = ({ settings }) => (settings.enabled === true ? 'No camera fade' : '');
const brief = ({ settings }) => (settings.enabled === true ? 'No-fade' : '');

module.exports = { prepare, edits, summary, badge, brief };
