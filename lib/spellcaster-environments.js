export const arenaEnvironments = {
  village: { label: "Village", file: "village-arena.glb", sky: 0x273451, fog: 0x596481, density: .012, moon: 0xabc9ff },
  outskirts: { label: "Village outskirts", file: "violet-arena.glb", sky: 0x382052, fog: 0x67408f, density: .0165, moon: 0xb98dff },
  trail: { label: "Country trail", file: "trail-arena.glb", sky: 0x394b65, fog: 0x647783, density: .016, moon: 0xb8ceff },
  forest: { label: "Forest", file: "forest-arena.glb", sky: 0x16283b, fog: 0x354f5b, density: .023, moon: 0x86bfc5 },
  snow: { label: "Snowy mountains", file: "snow-arena.glb", sky: 0x4f6788, fog: 0x849bb4, density: .019, moon: 0xc6e2ff },
  tower: { label: "White Wizard’s tower", file: "tower-arena.glb", sky: 0x3c375d, fog: 0x6d648e, density: .015, moon: 0xd7c7ff },
};

const progression = Object.keys(arenaEnvironments);
export const arenaForLevel = level => progression[Math.min(level - 1, progression.length - 1)] ?? "outskirts";
