// 1 free + 20 premium skin packs. All art is drawn with CSS/SVG and all sounds are synthesised.
(function (root) {
  // id, name, price, frame, path cell, base glow, dice bg, dice dots, pawn shape, animation, wave, note
  const rows = [
    ['classic', 'Classic Default', 0, '#8a6d3b', '#fffdf6', '#ffffff', '#ffffff', '#111827', 0, 'spin', 'square', 300],
    ['candy', 'Candy Land', 3500, '#ff6fb5', '#fff0f8', '#ffd1e8', '#ffb3da', '#8a1253', 1, 'bounce', 'sine', 520],
    ['ocean', 'Ocean Breeze', 4000, '#22b8cf', '#e3fafc', '#99e9f2', '#c5f6fa', '#0b7285', 2, 'ripple', 'sine', 260],
    ['galaxy', 'Neon Galaxy', 4500, '#b14cff', '#1c1238', '#7b2cff', '#2b0a57', '#e599ff', 3, 'trail', 'sawtooth', 330],
    ['diamond', 'Diamond Shine', 4500, '#a5d8ff', '#f4fbff', '#e7f5ff', '#e7f5ff', '#1864ab', 4, 'sparkle', 'triangle', 880],
    ['dragon', 'Fire Dragon', 5000, '#ff5c1f', '#2a0f08', '#ff8a00', '#c92a2a', '#ffe066', 5, 'fire', 'sawtooth', 150],
    ['royal', 'Royal Crown', 5000, '#f5c451', '#2b1a4a', '#ffd966', '#f5c451', '#3b1d00', 6, 'goldspin', 'triangle', 440],
    ['ice', 'Ice Kingdom', 4500, '#74c0fc', '#eaf6ff', '#d0ebff', '#d0ebff', '#1c4f82', 4, 'frost', 'triangle', 700],
    ['cyber', 'Cyber Tech', 4000, '#00f0c0', '#07161c', '#00f0c0', '#042f2e', '#5eead4', 7, 'pulse', 'square', 620],
    ['nature', 'Nature Park', 3000, '#5c940d', '#f4fce3', '#c0eb75', '#d8f5a2', '#2b5202', 2, 'leaf', 'sine', 390],
    ['shadow', 'Dark Shadow', 5000, '#6b6b7b', '#15151c', '#4b4b5c', '#0b0b10', '#d0d0e0', 3, 'shadow', 'sawtooth', 110],
    ['sunset', 'Sunset Glow', 3000, '#ff922b', '#fff4e6', '#ffc078', '#ffa94d', '#5f2500', 1, 'flip', 'triangle', 350],
    ['lotus', 'Pink Lotus', 3000, '#e64980', '#fff0f6', '#faa2c1', '#fcc2d7', '#7a1040', 6, 'bloom', 'sine', 470],
    ['desert', 'Desert Gold', 3000, '#c9963a', '#fbf1d9', '#e8cf8e', '#e8cf8e', '#4a2f00', 5, 'slide', 'square', 220],
    ['emerald', 'Emerald Court', 3500, '#0ca678', '#062a22', '#20c997', '#087f5b', '#e6fcf5', 4, 'swing', 'triangle', 500],
    ['ruby', 'Ruby Night', 3500, '#e03131', '#230a10', '#ff6b6b', '#8f1024', '#ffe3e3', 7, 'drop', 'square', 180],
    ['aurora', 'Aurora Sky', 4000, '#63e6be', '#0d1b2a', '#748ffc', '#123a5a', '#96f2d7', 2, 'aurora', 'sine', 580],
    ['steam', 'Copper Works', 3500, '#b5651d', '#2e2118', '#d9822b', '#6b3f1d', '#ffe8cc', 0, 'gear', 'square', 130],
    ['pixel', 'Pixel Retro', 3000, '#ffd43b', '#1b1b3a', '#4dabf7', '#ffd43b', '#1b1b3a', 7, 'step', 'square', 660],
    ['pearl', 'Moon Pearl', 4000, '#ced4ff', '#f8f9ff', '#e5dbff', '#f1f0ff', '#3b2f7a', 1, 'orbit', 'sine', 740],
    ['thunder', 'Thunder Strike', 5000, '#ffe066', '#111433', '#fab005', '#1c2160', '#ffe066', 5, 'zap', 'sawtooth', 240]
  ];
  const list = rows.map(([id, name, price, frame, cell, glow, dice, pip, shape, anim, wave, note]) =>
    ({ id, name, price, frame, cell, glow, dice, pip, shape, anim, wave, note }));
  const api = { list, byId: id => list.find(s => s.id === id) || list[0] };
  if (typeof module !== 'undefined') module.exports = api; else root.Skins = api;
})(this);
